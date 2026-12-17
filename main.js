'use strict';

/*
 * Tategaki Writer
 * Vertical (tategaki) writing view for Obsidian that works on desktop,
 * iPhone, iPad and Android. Aozora-style ruby: ｜漢字《かんじ》 / 漢字《かんじ》,
 * emphasis dots: 《《傍点》》.
 */

const obsidian = require('obsidian');
const { TextFileView, PluginSettingTab, Setting, Platform, setIcon, MarkdownView } = obsidian;

const VIEW_TYPE = 'tategaki-writer-view';
const ICON = 'book-open';

const DEFAULT_SETTINGS = {
	fontFamily: 'mincho', // mincho | gothic
	fontSize: 20,
	phoneFontSize: 18,
	lineHeight: 1.9,
	charsPerLine: 0, // 0 = fit to screen
	paper: 'warm', // warm | white | theme
	liveRuby: true,
	showToolbar: true,
	headLine: true,
	autoOpen: true,
	counterMode: 'chars', // chars | genko
};

const PRESETS = {
	bunko: { name: '文庫本ふう（1行38字）', fontFamily: 'mincho', fontSize: 18, phoneFontSize: 16, lineHeight: 1.85, charsPerLine: 38 },
	contest: { name: '応募原稿ふう（1行40字）', fontFamily: 'mincho', fontSize: 17, phoneFontSize: 15, lineHeight: 1.8, charsPerLine: 40 },
	genko: { name: '原稿用紙ふう（1行20字）', fontFamily: 'mincho', fontSize: 22, phoneFontSize: 20, lineHeight: 2.1, charsPerLine: 20 },
	screen: { name: '画面いっぱい', fontFamily: 'mincho', fontSize: 20, phoneFontSize: 18, lineHeight: 1.9, charsPerLine: 0 },
};

/* ------------------------------------------------------------------ */
/* Parsing                                                             */
/* ------------------------------------------------------------------ */

const KANJI_RUN = /[々〆〇ヶ一-鿿㐀-䶿豈-﫿\u{20000}-\u{3134F}]+$/u;
const MAX_RUBY_BASE = 50;

/**
 * Split one line of raw text into display segments.
 * Every segment keeps its raw start/end so the caret can be mapped back.
 */
function parseLine(raw) {
	const segs = [];
	let heading = 0;
	let i = 0;
	const hm = /^(#{1,6})[ \t]+/.exec(raw);
	if (hm) {
		heading = hm[1].length;
		segs.push({ type: 'hidden', start: 0, end: hm[0].length });
		i = hm[0].length;
	}
	let textStart = i;
	const flush = (end) => {
		if (end > textStart) segs.push({ type: 'text', start: textStart, end, text: raw.slice(textStart, end) });
	};
	while (i < raw.length) {
		const c = raw[i];
		if (c === '｜' || c === '|') {
			if (raw[i + 1] === '《') {
				flush(i);
				segs.push({ type: 'esc', start: i, end: i + 2, text: '《' });
				i += 2;
				textStart = i;
				continue;
			}
			const open = raw.indexOf('《', i + 1);
			if (open > i + 1 && open - (i + 1) <= MAX_RUBY_BASE && raw[open + 1] !== '《') {
				const base = raw.slice(i + 1, open);
				const close = raw.indexOf('》', open + 1);
				if (close > open + 1 && !/[｜|》]/.test(base)) {
					flush(i);
					segs.push({ type: 'ruby', start: i, end: close + 1, baseStart: i + 1, base, rt: raw.slice(open + 1, close) });
					i = close + 1;
					textStart = i;
					continue;
				}
			}
			i++;
			continue;
		}
		if (c === '《') {
			if (raw[i + 1] === '《') {
				const close = raw.indexOf('》》', i + 2);
				if (close > i + 2) {
					flush(i);
					segs.push({ type: 'emph', start: i, end: close + 2, innerStart: i + 2, text: raw.slice(i + 2, close) });
					i = close + 2;
					textStart = i;
					continue;
				}
				i += 2;
				continue;
			}
			const close = raw.indexOf('》', i + 1);
			if (close > i + 1) {
				const km = KANJI_RUN.exec(raw.slice(textStart, i));
				if (km) {
					const baseStart = i - km[0].length;
					flush(baseStart);
					segs.push({ type: 'ruby', start: baseStart, end: close + 1, baseStart, base: km[0], rt: raw.slice(i + 1, close) });
					i = close + 1;
					textStart = i;
					continue;
				}
			}
		}
		i++;
	}
	flush(raw.length);
	return { heading, segs };
}

/** Text as a reader sees it (ruby readings and markup removed). */
function displayText(raw) {
	let out = '';
	for (const s of parseLine(raw).segs) {
		if (s.type === 'text' || s.type === 'esc' || s.type === 'emph') out += s.text;
		else if (s.type === 'ruby') out += s.base;
	}
	return out;
}

function countChars(text) {
	let n = 0;
	for (const line of text.split('\n')) n += Array.from(displayText(line)).length;
	return n;
}

/** Rows and sheets of 20x20 genkō yōshi (simple estimate, no kinsoku). */
function genkoSheets(text) {
	let rows = 0;
	for (const line of text.split('\n')) {
		const len = Array.from(displayText(line)).length;
		rows += len === 0 ? 1 : Math.ceil(len / 20);
	}
	return rows / 20;
}

/* ------------------------------------------------------------------ */
/* DOM helpers                                                         */
/* ------------------------------------------------------------------ */

function clearEl(el) {
	while (el.firstChild) el.removeChild(el.firstChild);
}

function setVar(el, name, value) {
	if (typeof el.setCssProps === 'function') el.setCssProps({ [name]: value });
	else el.style.setProperty(name, value);
}

function segEl(doc, tag, cls, start, end, s, kind) {
	const el = doc.createElement(tag);
	if (cls) el.className = cls;
	el.dataset.start = String(start);
	el.dataset.end = String(end);
	el.dataset.s = String(s);
	if (kind) el.dataset.kind = kind;
	return el;
}

/** Raw markup for one rendered ruby / emphasis / escape element, read back from the DOM. */
function markupRawOf(el) {
	const d = el.dataset;
	const kind = d.kind;
	if (kind === 'hidden') return (d.raw || '') + el.textContent;
	// Untouched since it was drawn: give back exactly what the file had.
	if (d.raw !== undefined && d.shown === el.textContent) return d.raw;
	if (kind === 'ruby') {
		let base = '';
		let rt = '';
		for (const c of Array.from(el.childNodes)) {
			if (c.nodeType === 1 && (c.nodeName === 'RT' || c.nodeName === 'RP')) {
				if (c.nodeName === 'RT') rt += c.textContent;
			} else base += c.textContent;
		}
		if (!rt) return base;
		if (!base) return '';
		return '｜' + base + '《' + rt + '》';
	}
	if (kind === 'emph') return el.textContent ? '《《' + el.textContent + '》》' : '';
	return el.textContent; // esc and anything else: what is shown
}

/**
 * Text of a paragraph as read from the DOM; block children and <br> become \n.
 * Optionally maps a DOM point. Normally used for raw paragraphs, but it also
 * understands rendered ruby/emphasis, for paragraphs the browser edited or
 * split while they were rendered.
 */
function rawTextOf(p, tNode, tOff) {
	let out = '';
	let found = -1;
	const visit = (n) => {
		const kids = n.childNodes;
		for (let i = 0; i < kids.length; i++) {
			if (n === tNode && i === tOff) found = out.length;
			const c = kids[i];
			if (c.nodeType === 3) {
				if (c === tNode) found = out.length + Math.min(tOff, c.data.length);
				out += c.data;
			} else if (c.nodeName === 'BR') {
				out += '\n';
			} else if (c.nodeType === 1 && c.dataset && (c.dataset.kind === 'hidden' || c.dataset.kind === 'ruby' || c.dataset.kind === 'emph' || c.dataset.kind === 'esc')) {
				const before = out.length;
				const rawSeg = markupRawOf(c);
				out += rawSeg;
				if (tNode && (c === tNode || c.contains(tNode))) {
					found = out.length;
					const kind = c.dataset.kind;
					const inRt = tNode.nodeType === 3 ? tNode.parentElement && tNode.parentElement.closest('rt') : tNode.closest && tNode.closest('rt');
					if (!inRt && tNode.nodeType === 3 && tNode.parentNode === c && tNode === c.firstChild && (kind === 'ruby' || kind === 'emph')) {
						const lead = kind === 'emph' ? 2 : /^[｜|]/.test(rawSeg) ? 1 : 0;
						found = Math.min(before + lead + tOff, out.length);
					}
				}
			} else if (c.nodeName === 'DIV' || c.nodeName === 'P') {
				if (out && !out.endsWith('\n')) out += '\n';
				visit(c);
				if (!out.endsWith('\n')) out += '\n';
			} else if (c.nodeType === 1) {
				visit(c);
			}
		}
		if (n === tNode && tOff >= kids.length && found < 0) found = out.length;
	};
	visit(p);
	if (out.endsWith('\n')) out = out.slice(0, -1);
	if (found > out.length) found = out.length;
	return { text: out, offset: found };
}

/** Map a DOM point inside a rendered paragraph to a raw offset. */
function renderedOffset(p, node, offset) {
	const raw = p._raw || '';
	if (node === p) {
		const child = p.childNodes[offset];
		if (!child) return raw.length;
		return child.dataset && child.dataset.start ? Number(child.dataset.start) : 0;
	}
	const el = node.nodeType === 3 ? node.parentElement : node;
	if (!el) return 0;
	const rt = el.closest('rt');
	if (rt && p.contains(rt)) {
		const r = rt.closest('[data-start]');
		return r ? Number(r.dataset.end) : 0;
	}
	const seg = el.closest('[data-start]');
	if (!seg || !p.contains(seg)) return 0;
	const start = Number(seg.dataset.start);
	const end = Number(seg.dataset.end);
	if (node.nodeType !== 3) return offset === 0 ? start : end;
	const kind = seg.dataset.kind;
	if (kind === 'esc' || kind === 'hidden') return offset === 0 ? start : end;
	if ((kind === 'ruby' || kind === 'emph') && offset >= node.data.length) return end;
	return Math.min(Number(seg.dataset.s) + offset, end);
}

function cmpPos(a, b) {
	return a.line === b.line ? a.ch - b.ch : a.line - b.line;
}

/* ------------------------------------------------------------------ */
/* Editor                                                              */
/* ------------------------------------------------------------------ */

class TategakiEditor {
	constructor(parent, opts) {
		this.opts = opts || {};
		this.liveRuby = this.opts.liveRuby !== false;
		this.preview = false;
		this.composing = false;
		this.pointerDown = false;
		this.history = [{ text: '', sel: null }];
		this.hIndex = 0;
		this.hTimer = null;
		this.destroyed = false;

		this.doc = parent.ownerDocument;
		this.win = this.doc.defaultView || window;
		const el = (this.el = this.doc.createElement('div'));
		el.className = 'tw-editor';
		el.contentEditable = 'true';
		el.spellcheck = false;
		el.setAttribute('autocapitalize', 'off');
		el.setAttribute('autocorrect', 'off');
		el.setAttribute('role', 'textbox');
		el.setAttribute('aria-multiline', 'true');
		el.setAttribute('lang', 'ja');
		parent.appendChild(el);
		el.appendChild(this.makePara('', 'raw'));
		this.setEmptyMark(true);

		// Every change to the editable DOM comes through here, whoever made it
		// (typing, the IME, autocorrect, dictation, our own code). It keeps three
		// things from depending on which events a given keyboard sends:
		// the placeholder, the redraw, and noticing edits in a rendered paragraph.
		this.observer = null;
		const MO = this.win.MutationObserver || window.MutationObserver;
		if (MO) {
			this.observer = new MO((records) => this.onMutations(records));
			this.observer.observe(el, { childList: true, characterData: true, subtree: true });
		}

		this.listeners = [];
		const on = (target, type, fn, o) => {
			target.addEventListener(type, fn, o);
			this.listeners.push(() => target.removeEventListener(type, fn, o));
		};
		on(el, 'beforeinput', (e) => this.onBeforeInput(e));
		on(el, 'input', (e) => this.onInput(e));
		on(el, 'compositionstart', () => {
			this.composing = true;
			// Hide the placeholder at once: the composing text goes where it is drawn.
			this.setEmptyMark(false);
		});
		on(el, 'compositionend', () => {
			this.composing = false;
			this.repaint();
			// Let the browser finish its own DOM work for the composition first.
			window.setTimeout(() => {
				if (this.destroyed) return;
				this.syncFromDom();
				this.refreshModes();
			}, 0);
		});
		on(el, 'paste', (e) => this.onPaste(e));
		on(el, 'copy', (e) => this.onCopy(e, false));
		on(el, 'cut', (e) => this.onCopy(e, true));
		on(el, 'drop', (e) => e.preventDefault());
		on(el, 'dragover', (e) => e.preventDefault());
		on(el, 'keydown', (e) => {
			// iOS can drop a composition without compositionend; a plain key means it is over.
			if (this.composing && !e.isComposing && e.keyCode !== 229 && e.key !== 'Process') this.composing = false;
			this.onKeyDown(e);
		});
		on(el, 'pointerdown', () => {
			this.pointerDown = true;
		});
		on(this.doc, 'pointerup', () => {
			if (!this.pointerDown) return;
			this.pointerDown = false;
			window.setTimeout(() => this.refreshModes(), 0);
		});
		on(this.doc, 'pointercancel', () => {
			this.pointerDown = false;
		});
		on(this.doc, 'selectionchange', () => {
			if (this.pointerDown || this.composing) return;
			this.refreshModes();
			if (this.opts.onSelection) this.opts.onSelection();
		});
		on(el, 'blur', () => {
			if (this.composing) {
				this.composing = false;
				this.syncFromDom();
			}
			window.setTimeout(() => this.refreshModes(), 0);
		});
	}

	destroy() {
		this.destroyed = true;
		if (this.observer) this.observer.disconnect();
		this.observer = null;
		window.clearTimeout(this.hTimer);
		for (const off of this.listeners) off();
		this.listeners = [];
	}

	/* ---------- DOM changes ---------- */

	onMutations(records) {
		if (this.destroyed) return;
		this.noteMutations(records);
		if (this.composing) this.setEmptyMark(this.domEmpty());
		else this.updateEmpty();
		this.repaint();
	}

	/** Nothing on the page at all, judged from the DOM (usable while the IME is composing). */
	domEmpty() {
		return this.el.children.length <= 1 && this.el.textContent === '';
	}

	/**
	 * A rendered paragraph is only ever built detached, so any change inside an
	 * attached one was made by the browser (typing before the paragraph was
	 * switched to raw, a merge by Backspace, an IME). Mark it: from now on its
	 * text is read from the DOM instead of the remembered raw text.
	 */
	noteMutations(records) {
		for (const r of records) {
			let p = r.target;
			if (p === this.el) continue;
			while (p && p.parentNode !== this.el) p = p.parentNode;
			if (p && p._mode === 'rendered') p._dirty = true;
		}
	}

	/** Handle changes the observer has not reported yet (it reports after the event handlers). */
	flushMutations() {
		if (!this.observer) return;
		const records = this.observer.takeRecords();
		if (records.length) this.onMutations(records);
	}

	/* ---------- paragraphs ---------- */

	makePara(raw, mode) {
		const p = this.doc.createElement('div');
		this.setMode(p, mode, raw);
		return p;
	}

	paraRaw(p) {
		if (p._mode === 'rendered' && !p._dirty) return p._raw;
		return rawTextOf(p).text;
	}

	setMode(p, mode, raw) {
		if (raw === undefined) raw = this.paraRaw(p);
		clearEl(p);
		p._dirty = false;
		if (mode === 'rendered') {
			p._mode = 'rendered';
			p._raw = raw;
			this.renderPara(p, raw);
		} else {
			p._mode = 'raw';
			p._raw = undefined;
			const h = /^(#{1,6})[ \t]+/.exec(raw);
			p.className = 'tw-p is-raw' + (h ? ' tw-h tw-h' + h[1].length : '');
			if (raw) p.appendChild(this.doc.createTextNode(raw));
			else p.appendChild(this.doc.createElement('br'));
		}
	}

	renderPara(p, raw) {
		const { heading, segs } = parseLine(raw);
		p.className = 'tw-p is-rendered' + (heading ? ' tw-h tw-h' + heading : '');
		let visible = false;
		for (const s of segs) {
			if (s.type === 'hidden') {
				const h = segEl(this.doc, 'span', 'tw-hidden', s.start, s.end, s.end, 'hidden');
				h.dataset.raw = raw.slice(s.start, s.end);
				p.appendChild(h);
			} else if (s.type === 'text') {
				this.renderText(p, s);
				visible = true;
			} else if (s.type === 'esc') {
				const e = segEl(this.doc, 'span', 'tw-t', s.start, s.end, s.start, 'esc');
				e.textContent = s.text;
				e.dataset.raw = raw.slice(s.start, s.end);
				e.dataset.shown = e.textContent;
				p.appendChild(e);
				visible = true;
			} else if (s.type === 'ruby') {
				const r = segEl(this.doc, 'ruby', 'tw-ruby', s.start, s.end, s.baseStart, 'ruby');
				r.appendChild(this.doc.createTextNode(s.base));
				const rt = this.doc.createElement('rt');
				rt.textContent = s.rt;
				r.appendChild(rt);
				r.dataset.raw = raw.slice(s.start, s.end);
				r.dataset.shown = r.textContent;
				p.appendChild(r);
				visible = true;
			} else if (s.type === 'emph') {
				const e = segEl(this.doc, 'span', 'tw-emph', s.start, s.end, s.innerStart, 'emph');
				e.textContent = s.text;
				e.dataset.raw = raw.slice(s.start, s.end);
				e.dataset.shown = e.textContent;
				p.appendChild(e);
				visible = true;
			}
		}
		if (!visible) p.appendChild(this.doc.createElement('br'));
	}

	renderText(p, s) {
		// 縦中横: two half-width digits, or "!!" "!?" "?!" "??"
		const re = /[0-9]+|[!?]+/g;
		let last = 0;
		let m;
		const text = s.text;
		const push = (a, b, cls, kind) => {
			if (b <= a) return;
			const e = segEl(this.doc, 'span', cls, s.start + a, s.start + b, s.start + a, kind);
			e.textContent = text.slice(a, b);
			p.appendChild(e);
		};
		while ((m = re.exec(text))) {
			if (m[0].length !== 2) continue;
			push(last, m.index, 'tw-t');
			push(m.index, m.index + 2, 'tw-tcy', 'tcy');
			last = m.index + 2;
		}
		push(last, text.length, 'tw-t');
	}

	/* ---------- model ---------- */

	lines() {
		this.flushMutations();
		const out = [];
		for (const p of Array.from(this.el.children)) out.push(this.paraRaw(p));
		return out;
	}

	getText() {
		return this.lines().join('\n');
	}

	lineLen(line) {
		const p = this.el.children[line];
		return p ? this.paraRaw(p).length : 0;
	}

	setValue(text, keepSel) {
		const sel = keepSel ? this.getSel() : null;
		const lines = (text || '').split('\n');
		clearEl(this.el);
		const frag = this.doc.createDocumentFragment();
		for (const l of lines) frag.appendChild(this.makePara(l, this.liveRuby || this.preview ? 'rendered' : 'raw'));
		this.el.appendChild(frag);
		this.updateEmpty();
		if (sel) {
			this.setSel(this.clampPos(sel.anchor), this.clampPos(sel.focus));
			this.refreshModes();
		}
	}

	resetHistory() {
		window.clearTimeout(this.hTimer);
		this.history = [{ text: this.getText(), sel: null }];
		this.hIndex = 0;
	}

	clampPos(pos) {
		const n = this.el.children.length;
		const line = Math.max(0, Math.min(pos.line, n - 1));
		return { line, ch: Math.max(0, Math.min(pos.ch, this.lineLen(line))) };
	}

	/* ---------- selection ---------- */

	posFromDom(node, offset) {
		if (!node || !this.el.contains(node)) return null;
		const kids = this.el.children;
		if (node === this.el) {
			if (kids.length === 0) return { line: 0, ch: 0 };
			// offset counts child nodes; normalised content only has elements
			let idx = 0;
			for (let i = 0; i < offset && i < this.el.childNodes.length; i++) if (this.el.childNodes[i].nodeType === 1) idx++;
			if (idx >= kids.length) return { line: kids.length - 1, ch: this.lineLen(kids.length - 1) };
			return { line: idx, ch: 0 };
		}
		let p = node;
		while (p && p.parentNode !== this.el) p = p.parentNode;
		if (!p || p.nodeType !== 1) return null;
		const line = Array.prototype.indexOf.call(kids, p);
		if (line < 0) return null;
		let ch;
		if (p._mode === 'rendered' && !p._dirty) ch = renderedOffset(p, node, offset);
		else ch = rawTextOf(p, node, offset).offset;
		if (ch < 0) ch = 0;
		return { line, ch: Math.min(ch, this.lineLen(line)) };
	}

	getSel() {
		this.flushMutations();
		const s = this.win.getSelection();
		if (!s || s.rangeCount === 0 || !s.anchorNode) return null;
		if (!this.el.contains(s.anchorNode) || !this.el.contains(s.focusNode)) return null;
		const anchor = this.posFromDom(s.anchorNode, s.anchorOffset);
		const focus = this.posFromDom(s.focusNode, s.focusOffset);
		if (!anchor || !focus) return null;
		return { anchor, focus };
	}

	domFromPos(pos) {
		const p = this.el.children[pos.line];
		if (!p) return { node: this.el, offset: 0 };
		if (p._mode === 'rendered' && !p._dirty) {
			const kids = p.childNodes;
			for (let i = 0; i < kids.length; i++) {
				const k = kids[i];
				if (!k.dataset) continue;
				const st = Number(k.dataset.start);
				const en = Number(k.dataset.end);
				if (pos.ch <= st) return { node: p, offset: i };
				if (pos.ch < en) {
					const kind = k.dataset.kind;
					const t = k.firstChild;
					if (kind !== 'esc' && kind !== 'hidden' && t && t.nodeType === 3 && pos.ch >= Number(k.dataset.s)) {
						const off = pos.ch - Number(k.dataset.s);
						if (off <= t.data.length) return { node: t, offset: off };
					}
					return { node: p, offset: i + 1 };
				}
			}
			return { node: p, offset: kids.length };
		}
		let remaining = pos.ch;
		const w = this.doc.createTreeWalker(p, NodeFilter.SHOW_TEXT);
		let t;
		let last = null;
		while ((t = w.nextNode())) {
			if (remaining <= t.data.length) return { node: t, offset: remaining };
			remaining -= t.data.length;
			last = t;
		}
		if (last) return { node: last, offset: last.data.length };
		return { node: p, offset: 0 };
	}

	setSel(anchor, focus) {
		if (!focus) focus = anchor;
		const a = this.domFromPos(anchor);
		const f = this.domFromPos(focus);
		const s = this.win.getSelection();
		if (!s) return;
		try {
			s.setBaseAndExtent(a.node, a.offset, f.node, f.offset);
		} catch {
			/* ignore */
		}
	}

	focus() {
		this.el.focus({ preventScroll: true });
	}

	/** Show ruby everywhere except the paragraphs the selection touches. */
	refreshModes() {
		if (this.destroyed || this.composing) return;
		this.flushMutations();
		const kids = this.el.children;
		if (this.preview) {
			for (let i = 0; i < kids.length; i++) if (kids[i]._mode !== 'rendered' || kids[i]._dirty) kids[i].replaceWith(this.makePara(this.paraRaw(kids[i]), 'rendered'));
			return;
		}
		const sel = this.getSel();
		let lo = -1;
		let hi = -1;
		if (sel) {
			lo = Math.min(sel.anchor.line, sel.focus.line);
			hi = Math.max(sel.anchor.line, sel.focus.line);
		}
		let changed = false;
		for (let i = 0; i < kids.length; i++) {
			const want = !this.liveRuby || (i >= lo && i <= hi) ? 'raw' : 'rendered';
			if ((kids[i]._mode || 'raw') !== want || kids[i]._dirty) {
				// A fresh element avoids stale ruby painting in WebKit.
				const old = kids[i];
				old.replaceWith(this.makePara(this.paraRaw(old), want));
				changed = true;
			}
		}
		if (changed) {
			if (sel) this.setSel(sel.anchor, sel.focus);
			this.repaint();
		}
	}

	/* ---------- editing ---------- */

	onKeyDown(e) {
		const mod = e.metaKey || e.ctrlKey;
		if (!mod || e.altKey) return;
		const k = e.key.toLowerCase();
		if (k === 'z') {
			e.preventDefault();
			e.stopPropagation();
			if (e.shiftKey) this.redo();
			else this.undo();
		} else if (k === 'y' && !e.metaKey) {
			e.preventDefault();
			e.stopPropagation();
			this.redo();
		} else if (k === 'b' || k === 'i' || k === 'u') {
			e.preventDefault();
		}
	}

	onBeforeInput(e) {
		const t = e.inputType || '';
		if (this.preview) {
			e.preventDefault();
			return;
		}
		if (t === 'historyUndo') {
			e.preventDefault();
			this.undo();
			return;
		}
		if (t === 'historyRedo') {
			e.preventDefault();
			this.redo();
			return;
		}
		if (t.startsWith('format')) {
			e.preventDefault();
			return;
		}
		if (t.startsWith('insert')) this.setEmptyMark(false);
		if (t.indexOf('Composition') >= 0 || e.isComposing) return;
		// A non-composing edit while the flag is still up: the composition ended without telling us.
		if (this.composing) {
			this.composing = false;
			this.syncFromDom();
		}
		const sel = this.getSel();
		if (!sel) return;
		let a = sel.anchor;
		let b = sel.focus;
		if (cmpPos(a, b) > 0) [a, b] = [b, a];
		const collapsed = cmpPos(a, b) === 0;
		const multi = a.line !== b.line;
		// The browser may edit by itself only inside one raw paragraph. A rendered
		// one (the caret got there before it was switched) is edited through the model.
		const para = this.el.children[a.line];
		const native = !multi && para && para._mode === 'raw';

		let text = null;
		if (t === 'insertParagraph' || t === 'insertLineBreak') {
			text = '\n';
		} else if (t === 'insertFromPaste' || t === 'insertFromDrop' || t === 'insertFromYank') {
			text = (e.dataTransfer && e.dataTransfer.getData('text/plain')) || e.data || '';
		} else if (t.startsWith('delete')) {
			if (multi) {
				text = '';
			} else if (collapsed && /Backward$/.test(t) && a.ch === 0) {
				e.preventDefault();
				if (a.line > 0) this.replace({ line: a.line - 1, ch: this.lineLen(a.line - 1) }, a, '');
				return;
			} else if (collapsed && /Forward$/.test(t) && a.ch >= this.lineLen(a.line)) {
				e.preventDefault();
				if (a.line < this.el.children.length - 1) this.replace(a, { line: a.line + 1, ch: 0 }, '');
				return;
			} else if (native) {
				return; // native delete inside one raw paragraph
			} else {
				if (collapsed) {
					const tr = typeof e.getTargetRanges === 'function' ? e.getTargetRanges()[0] : null;
					const s0 = tr ? this.posFromDom(tr.startContainer, tr.startOffset) : null;
					const e0 = tr ? this.posFromDom(tr.endContainer, tr.endOffset) : null;
					if (s0 && e0 && cmpPos(s0, e0) !== 0) {
						a = cmpPos(s0, e0) < 0 ? s0 : e0;
						b = cmpPos(s0, e0) < 0 ? e0 : s0;
					} else {
						const r = para ? this.paraRaw(para) : '';
						const pair = (i) => i >= 1 && /[\uDC00-\uDFFF]/.test(r[i]) && /[\uD800-\uDBFF]/.test(r[i - 1]);
						if (/Backward$/.test(t)) a = { line: a.line, ch: Math.max(0, a.ch - (pair(a.ch - 1) ? 2 : 1)) };
						else b = { line: b.line, ch: Math.min(r.length, b.ch + (pair(b.ch + 1) ? 2 : 1)) };
					}
				}
				text = '';
			}
		} else if (t === 'insertText' || t === 'insertReplacementText') {
			if (native) return; // native typing inside one raw paragraph
			text = e.data != null ? e.data : (e.dataTransfer && e.dataTransfer.getData('text/plain')) || '';
		} else {
			if (multi) e.preventDefault();
			return;
		}
		e.preventDefault();
		this.replace(a, b, text);
	}

	onInput(e) {
		if (this.composing && e && e.isComposing === false && !/Composition/.test(e.inputType || '')) this.composing = false;
		if (this.composing) {
			// Read only; the DOM is left alone while the IME works.
			this.setEmptyMark(this.domEmpty());
			this.repaint();
			if (this.opts.onTyping) this.opts.onTyping();
			return;
		}
		this.syncFromDom();
	}

	onPaste(e) {
		if (this.preview) {
			e.preventDefault();
			return;
		}
		const dt = e.clipboardData;
		if (!dt) return;
		e.preventDefault();
		const text = dt.getData('text/plain');
		const sel = this.getSel();
		if (!sel) return;
		let a = sel.anchor;
		let b = sel.focus;
		if (cmpPos(a, b) > 0) [a, b] = [b, a];
		this.replace(a, b, text);
	}

	onCopy(e, cut) {
		const sel = this.getSel();
		if (!sel || !e.clipboardData) return;
		let a = sel.anchor;
		let b = sel.focus;
		if (cmpPos(a, b) > 0) [a, b] = [b, a];
		if (cmpPos(a, b) === 0) return;
		e.preventDefault();
		e.clipboardData.setData('text/plain', this.textBetween(a, b));
		if (cut && !this.preview) this.replace(a, b, '');
	}

	textBetween(a, b) {
		const lines = this.lines();
		if (a.line === b.line) return lines[a.line].slice(a.ch, b.ch);
		const out = [lines[a.line].slice(a.ch)];
		for (let i = a.line + 1; i < b.line; i++) out.push(lines[i]);
		out.push(lines[b.line].slice(0, b.ch));
		return out.join('\n');
	}

	selectedText() {
		const sel = this.getSel();
		if (!sel) return '';
		let a = sel.anchor;
		let b = sel.focus;
		if (cmpPos(a, b) > 0) [a, b] = [b, a];
		return this.textBetween(a, b);
	}

	/**
	 * Replace raw range a..b with text. caret: offset inside the inserted
	 * text to leave the caret at (default: end of insertion).
	 */
	replace(a, b, text, caret) {
		this.flushMutations();
		this.commitHistory();
		text = String(text).replace(/\r\n?/g, '\n');
		const kids = this.el.children;
		if (kids.length === 0) this.el.appendChild(this.makePara('', 'raw'));
		a = this.clampPos(a);
		b = this.clampPos(b);
		const before = this.paraRaw(kids[a.line]).slice(0, a.ch);
		const after = this.paraRaw(kids[b.line]).slice(b.ch);
		const ins = text.split('\n');
		const newLines = ins.map((s, i) => (i === 0 ? before : '') + s + (i === ins.length - 1 ? after : ''));
		const ref = kids[b.line + 1] || null;
		for (let i = b.line; i >= a.line; i--) kids[i].remove();
		const frag = this.doc.createDocumentFragment();
		for (const l of newLines) frag.appendChild(this.makePara(l, 'raw'));
		this.el.insertBefore(frag, ref);

		let pos;
		if (caret === undefined || caret === null) {
			pos = { line: a.line + newLines.length - 1, ch: newLines[newLines.length - 1].length - after.length };
		} else {
			const head = text.slice(0, caret).split('\n');
			pos = head.length === 1 ? { line: a.line, ch: a.ch + head[0].length } : { line: a.line + head.length - 1, ch: head[head.length - 1].length };
		}
		this.setSel(pos);
		this.afterChange(true);
		this.refreshModes();
		this.ensureCaretVisible();
	}

	insertAtCursor(text, caret) {
		const sel = this.getSel() || this.lastSel || { anchor: { line: this.el.children.length - 1, ch: this.lineLen(this.el.children.length - 1) } };
		let a = sel.anchor;
		let b = sel.focus || sel.anchor;
		if (cmpPos(a, b) > 0) [a, b] = [b, a];
		this.focus();
		this.replace(a, b, text, caret);
	}

	/** Wrap the selection (single line) or insert an empty pair at the caret. */
	wrapSelection(open, close) {
		const sel = this.getSel() || this.lastSel;
		if (!sel) return;
		let a = sel.anchor;
		let b = sel.focus || sel.anchor;
		if (cmpPos(a, b) > 0) [a, b] = [b, a];
		if (a.line !== b.line) b = { line: a.line, ch: this.lineLen(a.line) };
		const inner = this.paraRaw(this.el.children[a.line]).slice(a.ch, b.ch);
		this.focus();
		if (inner) this.replace(a, b, open.pre + inner + open.mid + close, (open.pre + inner + open.mid).length);
		else this.replace(a, b, open.empty + close, open.empty.length);
	}

	insertRuby() {
		// selection → ｜漢字《|》, caret → 《|》 (reading for the kanji just before)
		this.wrapSelection({ pre: '｜', mid: '《', empty: '《' }, '》');
	}

	insertEmphasis() {
		this.wrapSelection({ pre: '《《', mid: '', empty: '《《' }, '》》');
	}

	/** Bring the DOM back to one <div> per line after native edits. */
	syncFromDom() {
		if (this.destroyed || this.composing) return;
		this.flushMutations();
		const el = this.el;
		let odd = false;
		for (const n of Array.from(el.childNodes)) {
			if (n.nodeType === 1 && n.nodeName === 'DIV') {
				// Not one of ours (the browser split a line), or a rendered one it edited.
				if (!n._mode || n._dirty) odd = true;
				if (n._mode !== 'rendered' && (n.querySelector('div,p') || n.querySelectorAll('br').length > (n.lastChild && n.lastChild.nodeName === 'BR' ? 1 : 0))) odd = true;
				continue;
			}
			if (n.nodeType === 3 && n.data === '') {
				n.remove();
				continue;
			}
			odd = true;
		}
		if (el.children.length === 0) odd = true;
		if (odd) this.rebuildOdd();
		this.afterChange(false);
	}

	rebuildOdd() {
		const el = this.el;
		const s = this.win.getSelection();
		const aNode = s && s.anchorNode;
		const aOff = s ? s.anchorOffset : 0;
		// Group top-level nodes: block divs stand alone, inline runs become one group.
		const groups = [];
		let run = null;
		for (const n of Array.from(el.childNodes)) {
			if (n.nodeType === 1 && (n.nodeName === 'DIV' || n.nodeName === 'P')) {
				run = null;
				groups.push([n]);
			} else {
				if (!run) {
					run = [];
					groups.push(run);
				}
				run.push(n);
			}
		}
		const lines = [];
		let caret = null;
		for (const g of groups) {
			let text = '';
			let off = -1;
			if (g.length === 1 && g[0].nodeType === 1 && g[0]._mode === 'rendered' && !g[0]._dirty) {
				text = g[0]._raw;
				if (aNode && g[0].contains(aNode)) off = renderedOffset(g[0], aNode, aOff);
			} else if (g.length === 1 && g[0].nodeType === 1 && (g[0].nodeName === 'DIV' || g[0].nodeName === 'P')) {
				const r = rawTextOf(g[0], aNode, aOff);
				text = r.text;
				if (aNode && (g[0] === aNode || g[0].contains(aNode))) off = r.offset;
			} else {
				for (const n of g) {
					const before = text.length;
					if (n.nodeType === 3) {
						if (n === aNode) off = before + aOff;
						text += n.data;
					} else if (n.nodeName === 'BR') {
						text += '\n';
					} else {
						const r = rawTextOf(n, aNode, aOff);
						if (aNode && (n === aNode || n.contains(aNode))) off = before + r.offset;
						text += r.text;
					}
				}
			}
			const parts = text.split('\n');
			if (off >= 0 && !caret) {
				const head = text.slice(0, off).split('\n');
				caret = { line: lines.length + head.length - 1, ch: head[head.length - 1].length };
			}
			for (const part of parts) lines.push(part);
		}
		if (lines.length === 0) lines.push('');
		clearEl(el);
		const frag = this.doc.createDocumentFragment();
		lines.forEach((l, i) => frag.appendChild(this.makePara(l, caret && caret.line === i ? 'raw' : this.liveRuby ? 'rendered' : 'raw')));
		el.appendChild(frag);
		this.setSel(caret || { line: lines.length - 1, ch: lines[lines.length - 1].length });
	}

	afterChange(immediate) {
		this.updateEmpty();
		this.repaint();
		if (immediate) this.commitHistory();
		else this.scheduleHistory();
		if (this.opts.onChange) this.opts.onChange();
		if (this.opts.onTyping) this.opts.onTyping();
	}

	updateEmpty() {
		const kids = this.el.children;
		const empty = kids.length === 0 || (kids.length === 1 && this.paraRaw(kids[0]) === '');
		this.setEmptyMark(empty);
	}

	/** The placeholder state lives on the parent so the editable DOM is never touched for it. */
	setEmptyMark(empty) {
		const host = this.el.parentElement;
		if (host) host.classList.toggle('tw-empty', empty);
	}

	/**
	 * WebKit (iPhone/iPad) sometimes leaves deleted glyphs and the old placeholder
	 * painted in vertical text. Flipping a paint-only style on the parent makes it
	 * redraw the whole editor without touching the editable DOM.
	 */
	repaint() {
		if (this.paintQueued || this.destroyed) return;
		this.paintQueued = true;
		const raf = this.win.requestAnimationFrame || ((f) => this.win.setTimeout(f, 16));
		raf(() => {
			this.paintQueued = false;
			const host = this.el.parentElement;
			if (host && !this.destroyed) host.classList.toggle('tw-rp');
		});
	}

	ensureCaretVisible() {
		const s = this.win.getSelection();
		if (!s || s.rangeCount === 0) return;
		const scroller = this.opts.scroller;
		if (!scroller) return;
		let rect = s.getRangeAt(0).getBoundingClientRect();
		if (!rect || (rect.width === 0 && rect.height === 0)) {
			const p = this.el.children[(this.getSel() || { anchor: { line: 0 } }).anchor.line];
			if (!p) return;
			rect = p.getBoundingClientRect();
			rect = { left: rect.right - 2, right: rect.right };
		}
		const box = scroller.getBoundingClientRect();
		const margin = 48;
		if (rect.left < box.left + margin) scroller.scrollLeft -= box.left + margin - rect.left;
		else if (rect.right > box.right - margin) scroller.scrollLeft += rect.right - (box.right - margin);
	}

	/* ---------- history ---------- */

	scheduleHistory() {
		window.clearTimeout(this.hTimer);
		this.hTimer = window.setTimeout(() => this.commitHistory(), 600);
	}

	commitHistory() {
		window.clearTimeout(this.hTimer);
		const text = this.getText();
		const cur = this.history[this.hIndex];
		if (cur && cur.text === text) {
			cur.sel = this.getSel() || cur.sel;
			return;
		}
		this.history.length = this.hIndex + 1;
		this.history.push({ text, sel: this.getSel() });
		if (this.history.length > 300) this.history.shift();
		this.hIndex = this.history.length - 1;
	}

	undo() {
		this.commitHistory();
		if (this.hIndex === 0) return;
		this.hIndex--;
		this.applyState(this.history[this.hIndex]);
	}

	redo() {
		this.commitHistory();
		if (this.hIndex >= this.history.length - 1) return;
		this.hIndex++;
		this.applyState(this.history[this.hIndex]);
	}

	applyState(state) {
		this.setValue(state.text, false);
		const pos = state.sel ? state.sel.focus : { line: this.el.children.length - 1, ch: 1e9 };
		this.focus();
		this.setSel(this.clampPos(pos));
		this.refreshModes();
		this.ensureCaretVisible();
		if (this.opts.onChange) this.opts.onChange();
	}

	setPreview(on) {
		this.preview = on;
		this.el.contentEditable = on ? 'false' : 'true';
		this.el.classList.toggle('is-preview', on);
		if (on) this.el.blur();
		this.refreshModes();
	}

	setLiveRuby(on) {
		this.liveRuby = on;
		this.refreshModes();
	}
}

/* ------------------------------------------------------------------ */
/* View                                                                */
/* ------------------------------------------------------------------ */

const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/;

class TategakiView extends TextFileView {
	constructor(leaf, plugin) {
		super(leaf);
		this.plugin = plugin;
		this.frontmatter = '';
		this.eol = '\n';
		this.editor = null;
		this.pendingData = null;
		this.quietTimer = null;
		this.countTimer = null;
	}

	getViewType() {
		return VIEW_TYPE;
	}

	getDisplayText() {
		return this.file ? this.file.basename : '縦書き';
	}

	getIcon() {
		return ICON;
	}

	canAcceptExtension(ext) {
		return ext === 'md';
	}

	async onOpen() {
		this.ensureUi();
	}

	async onClose() {
		this.teardown();
	}

	onunload() {
		this.teardown();
		if (super.onunload) super.onunload();
	}

	teardown() {
		if (this.resizeObserver) this.resizeObserver.disconnect();
		this.resizeObserver = null;
		if (this.editor) this.editor.destroy();
		this.editor = null;
		this.uiReady = false;
	}

	ensureUi() {
		if (this.uiReady) return;
		this.uiReady = true;
		const root = this.contentEl;
		const doc = root.ownerDocument;
		clearEl(root);
		root.classList.add('tw-view');
		this.scroller = root.appendChild(doc.createElement('div'));
		this.scroller.className = 'tw-scroller';
		this.editor = new TategakiEditor(this.scroller, {
			liveRuby: this.plugin.settings.liveRuby,
			scroller: this.scroller,
			onChange: () => this.onEditorChange(),
			onTyping: () => this.setQuiet(true),
			onSelection: () => this.scheduleCount(),
		});

		this.buildToolbar(root);

		this.addAction('eye', 'プレビュー（ルビをすべて表示）', () => this.togglePreview());
		this.addAction('file-text', '横書きで開く', () => this.plugin.openInMarkdown(this.leaf));

		this.registerDomEvent(root, 'pointerdown', () => this.setQuiet(false));
		this.registerDomEvent(root, 'pointermove', (e) => {
			if (e.pointerType === 'mouse') this.setQuiet(false);
		});
		this.registerDomEvent(doc, 'visibilitychange', () => {
			if (doc.visibilityState === 'hidden') this.flushSave();
		});
		this.registerDomEvent(this.editor.el, 'blur', () => this.flushSave());
		if (window.visualViewport) {
			this.registerDomEvent(window.visualViewport, 'resize', () => this.layout());
			this.registerDomEvent(window.visualViewport, 'scroll', () => this.layout());
		}
		if (typeof ResizeObserver !== 'undefined') {
			this.resizeObserver = new ResizeObserver(() => this.layout());
			this.resizeObserver.observe(root);
		}
		this.applySettings();
	}

	buildToolbar(root) {
		const doc = root.ownerDocument;
		const bar = (this.toolbar = root.appendChild(doc.createElement('div')));
		bar.className = 'tw-toolbar';
		const btn = (label, title, fn, icon) => {
			const b = bar.appendChild(doc.createElement('button'));
			b.className = 'tw-btn clickable-icon';
			b.setAttribute('aria-label', title);
			b.type = 'button';
			if (icon) setIcon(b, icon);
			else b.textContent = label;
			// keep the editor focused (and the iOS keyboard up)
			b.addEventListener('mousedown', (e) => e.preventDefault());
			b.addEventListener('click', (e) => {
				e.preventDefault();
				fn();
			});
			return b;
		};
		this.editBtns = [
			btn('ルビ', 'ルビをつける（選んだ文字に｜《》）', () => this.editor.insertRuby()),
			btn('傍点', '傍点をつける（《《》》）', () => this.editor.insertEmphasis()),
			btn('――', 'ダッシュ', () => this.editor.insertAtCursor('――')),
			btn('……', '三点リーダー', () => this.editor.insertAtCursor('……')),
			btn('', '元に戻す', () => this.editor.undo(), 'undo-2'),
			btn('', 'やり直す', () => this.editor.redo(), 'redo-2'),
		];
		this.previewBtn = btn('', 'プレビュー', () => this.togglePreview(), 'eye');
		const counter = (this.counter = bar.appendChild(doc.createElement('button')));
		counter.type = 'button';
		counter.className = 'tw-counter';
		counter.setAttribute('aria-label', '字数の表示を切り替える');
		counter.addEventListener('mousedown', (e) => e.preventDefault());
		counter.addEventListener('click', () => {
			const s = this.plugin.settings;
			s.counterMode = s.counterMode === 'chars' ? 'genko' : 'chars';
			this.plugin.saveSettings();
			this.updateCount();
		});
		// Remember the caret while toolbar buttons are being tapped.
		this.registerDomEvent(doc, 'selectionchange', () => {
			const sel = this.editor && this.editor.getSel();
			if (sel) this.editor.lastSel = sel;
		});
	}

	applySettings() {
		if (!this.editor) return;
		const s = this.plugin.settings;
		const root = this.contentEl;
		root.classList.toggle('tw-gothic', s.fontFamily === 'gothic');
		root.classList.toggle('tw-mincho', s.fontFamily !== 'gothic');
		for (const p of ['warm', 'white', 'theme']) root.classList.toggle('tw-paper-' + p, s.paper === p);
		root.classList.toggle('tw-no-toolbar', !s.showToolbar);
		root.classList.toggle('tw-headline', s.headLine !== false);
		// iPhone / iPad (WebKit) need a different box for the page; see styles.css.
		root.classList.toggle('tw-webkit', !!(Platform.isIosApp || Platform.isSafari));
		const size = Platform.isPhone ? s.phoneFontSize : s.fontSize;
		setVar(root, '--tw-font-size', size + 'px');
		setVar(root, '--tw-line-height', String(s.lineHeight));
		this.editor.setLiveRuby(s.liveRuby);
		this.layout();
		this.updateCount();
	}

	/** Column length: fixed characters per line, but never under the keyboard. */
	layout() {
		if (!this.editor || !this.scroller) return;
		const s = this.plugin.settings;
		const size = Platform.isPhone ? s.phoneFontSize : s.fontSize;
		const root = this.contentEl;
		const rect = root.getBoundingClientRect();
		let kb = 0;
		const vv = window.visualViewport;
		if (vv && rect.height > 0) kb = Math.max(0, Math.round(rect.bottom - (vv.height + vv.offsetTop)));
		if (kb > rect.height * 0.8) kb = 0;
		setVar(root, '--tw-kb', kb + 'px');
		const toolbarSpace = s.showToolbar ? 56 : 0;
		const padding = Math.max(24, Math.round(size * 1.6));
		const avail = Math.max(size * 4, rect.height - kb - toolbarSpace - padding * 2);
		const want = s.charsPerLine > 0 ? s.charsPerLine * size + 1 : avail;
		const len = Math.floor(Math.max(size * 4, Math.min(want, avail)));
		// Centre the column in the part of the screen that the keyboard and the
		// toolbar leave free, so the foot of a line never ends up under either.
		const top = Math.max(Math.round(size * 0.75), Math.round((rect.height - kb - toolbarSpace - len) / 2));
		setVar(root, '--tw-column', len + 'px');
		setVar(root, '--tw-top', top + 'px');
		setVar(root, '--tw-pad', padding + 'px');
		root.classList.toggle('tw-narrow', rect.width < 520);
		const key = kb + ':' + len + ':' + top;
		if (key !== this.layoutKey) {
			this.layoutKey = key;
			// The lines were re-wrapped (keyboard shown or hidden, rotation): keep the caret on screen.
			window.setTimeout(() => {
				if (this.editor && this.contentEl.ownerDocument.activeElement === this.editor.el) this.editor.ensureCaretVisible();
			}, 60);
		}
	}

	setQuiet(on) {
		if (!this.toolbar) return;
		window.clearTimeout(this.quietTimer);
		this.toolbar.classList.toggle('is-quiet', on);
		if (on) this.quietTimer = window.setTimeout(() => this.setQuiet(false), 2500);
	}

	togglePreview() {
		if (!this.editor) return;
		const on = !this.editor.preview;
		this.editor.setPreview(on);
		this.contentEl.classList.toggle('tw-previewing', on);
		this.previewBtn.classList.toggle('is-active', on);
		for (const b of this.editBtns) b.disabled = on;
	}

	onEditorChange() {
		this.data = this.getViewData();
		this.requestSave();
		this.scheduleCount();
	}

	flushSave() {
		if (!this.editor || !this.file) return;
		// While the IME is still composing, save what is on the page as it is:
		// the app may be closed before the composition ever ends.
		if (!this.editor.composing) this.editor.commitHistory();
		const data = this.getViewData();
		if (data !== this.data) this.data = data;
		this.save();
	}

	scheduleCount() {
		window.clearTimeout(this.countTimer);
		this.countTimer = window.setTimeout(() => this.updateCount(), 250);
	}

	updateCount() {
		if (!this.editor || !this.counter) return;
		const text = this.editor.getText();
		const selText = this.editor.selectedText();
		const mode = this.plugin.settings.counterMode;
		let label;
		if (mode === 'genko') {
			const sheets = genkoSheets(text);
			label = '400字詰め ' + (Math.round(sheets * 10) / 10).toFixed(1) + '枚';
		} else {
			const total = countChars(text).toLocaleString('ja-JP');
			label = selText ? countChars(selText).toLocaleString('ja-JP') + ' / ' + total + '字' : total + '字';
		}
		this.counter.textContent = label;
	}

	getViewData() {
		if (!this.editor) return this.data || '';
		let body = this.editor.getText();
		if (this.eol !== '\n') body = body.replace(/\n/g, this.eol);
		return this.frontmatter + body;
	}

	setViewData(data, clear) {
		this.ensureUi();
		if (this.editor.composing) {
			this.pendingData = { data, clear };
			const done = () => {
				this.editor.el.removeEventListener('compositionend', done);
				window.setTimeout(() => {
					const p = this.pendingData;
					this.pendingData = null;
					if (p) this.setViewData(p.data, p.clear);
				}, 20);
			};
			this.editor.el.addEventListener('compositionend', done);
			return;
		}
		this.data = data;
		this.eol = data.indexOf('\r\n') >= 0 ? '\r\n' : '\n';
		const fm = FRONTMATTER.exec(data);
		this.frontmatter = fm ? fm[0] : '';
		const body = data.slice(this.frontmatter.length).replace(/\r\n/g, '\n');
		if (!clear && body === this.editor.getText()) return;
		this.editor.setValue(body, !clear);
		if (clear) {
			this.editor.resetHistory();
			if (this.editor.preview) this.togglePreview();
		} else {
			this.editor.commitHistory();
		}
		this.layout();
		this.updateCount();
	}

	clear() {
		if (this.editor) {
			this.editor.setValue('', false);
			this.editor.resetHistory();
		}
	}
}

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

class TategakiSettingTab extends PluginSettingTab {
	constructor(app, plugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display() {
		const { containerEl } = this;
		containerEl.empty();
		const s = this.plugin.settings;
		const save = async () => {
			await this.plugin.saveSettings();
		};

		new Setting(containerEl)
			.setName('プリセット')
			.setDesc('よく使う組み方をまとめて選べます。選んだあとで下の項目を細かく変えられます。')
			.addDropdown((d) => {
				d.addOption('', '選ぶ…');
				for (const [k, p] of Object.entries(PRESETS)) d.addOption(k, p.name);
				d.setValue('');
				d.onChange(async (v) => {
					const p = PRESETS[v];
					if (!p) return;
					Object.assign(s, { fontFamily: p.fontFamily, fontSize: p.fontSize, phoneFontSize: p.phoneFontSize, lineHeight: p.lineHeight, charsPerLine: p.charsPerLine });
					await save();
					this.display();
				});
			});

		new Setting(containerEl).setName('書体').addDropdown((d) =>
			d
				.addOption('mincho', '明朝体')
				.addOption('gothic', 'ゴシック体')
				.setValue(s.fontFamily)
				.onChange(async (v) => {
					s.fontFamily = v;
					await save();
				})
		);

		new Setting(containerEl)
			.setName('文字の大きさ')
			.setDesc('パソコンとiPadで使う大きさです。')
			.addSlider((sl) =>
				sl
					.setLimits(12, 36, 1)
					.setValue(s.fontSize)
					.setDynamicTooltip()
					.onChange(async (v) => {
						s.fontSize = v;
						await save();
					})
			);

		new Setting(containerEl)
			.setName('スマホでの文字の大きさ')
			.setDesc('iPhoneやAndroidのスマホで使う大きさです。')
			.addSlider((sl) =>
				sl
					.setLimits(12, 32, 1)
					.setValue(s.phoneFontSize)
					.setDynamicTooltip()
					.onChange(async (v) => {
						s.phoneFontSize = v;
						await save();
					})
			);

		new Setting(containerEl).setName('行間').addSlider((sl) =>
			sl
				.setLimits(1.3, 2.6, 0.05)
				.setValue(s.lineHeight)
				.setDynamicTooltip()
				.onChange(async (v) => {
					s.lineHeight = v;
					await save();
				})
		);

		new Setting(containerEl)
			.setName('1行の文字数')
			.setDesc('0にすると画面の高さに合わせます。画面に入りきらないときは、入る分だけで折り返します。')
			.addText((t) => {
				t.inputEl.type = 'number';
				t.inputEl.min = '0';
				t.inputEl.max = '80';
				t.setValue(String(s.charsPerLine)).onChange(async (v) => {
					const n = Math.max(0, Math.min(80, parseInt(v, 10) || 0));
					s.charsPerLine = n;
					await save();
				});
			});

		new Setting(containerEl).setName('紙の色').addDropdown((d) =>
			d
				.addOption('warm', '生成り（あたたかい紙の色）')
				.addOption('white', '白')
				.addOption('theme', 'テーマに合わせる')
				.setValue(s.paper)
				.onChange(async (v) => {
					s.paper = v;
					await save();
				})
		);

		new Setting(containerEl)
			.setName('書きながらルビを表示')
			.setDesc('オンにすると、カーソルのある段落だけ｜《》の記号のまま、ほかの段落はルビで表示します。オフにすると常に記号のまま表示します。')
			.addToggle((t) =>
				t.setValue(s.liveRuby).onChange(async (v) => {
					s.liveRuby = v;
					await save();
				})
			);

		new Setting(containerEl)
			.setName('下の小さなツールバーを表示')
			.setDesc('ルビ・傍点・ダッシュなどのボタンと字数です。')
			.addToggle((t) =>
				t.setValue(s.showToolbar).onChange(async (v) => {
					s.showToolbar = v;
					await save();
				})
			);

		new Setting(containerEl)
			.setName('行頭に薄い線を引く')
			.setDesc('行の頭のそろいと、字下げの空白が見やすくなります。')
			.addToggle((t) =>
				t.setValue(s.headLine !== false).onChange(async (v) => {
					s.headLine = v;
					await save();
				})
			);

		new Setting(containerEl)
			.setName('指定したノートは自動で縦書き')
			.setDesc('プロパティに tategaki: true があるノートを開くと、縦書きで表示します。')
			.addToggle((t) =>
				t.setValue(s.autoOpen).onChange(async (v) => {
					s.autoOpen = v;
					await save();
				})
			);
	}
}

/* ------------------------------------------------------------------ */
/* Plugin                                                              */
/* ------------------------------------------------------------------ */

class TategakiWriterPlugin extends obsidian.Plugin {
	async onload() {
		await this.loadSettings();
		this.skipAuto = new Set();

		this.registerView(VIEW_TYPE, (leaf) => new TategakiView(leaf, this));

		this.addRibbonIcon(ICON, '縦書きで開く', () => {
			const file = this.app.workspace.getActiveFile();
			if (file && file.extension === 'md') this.openInVertical(this.app.workspace.getLeaf(false), file);
		});

		this.addCommand({
			id: 'open-vertical',
			name: '今のノートを縦書きで開く',
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!file || file.extension !== 'md') return false;
				if (!checking) this.openInVertical(this.app.workspace.getLeaf(false), file);
				return true;
			},
		});

		this.addCommand({
			id: 'open-markdown',
			name: '横書きに戻す',
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(TategakiView);
				if (!view) return false;
				if (!checking) this.openInMarkdown(view.leaf);
				return true;
			},
		});

		const viewCommand = (id, name, fn) =>
			this.addCommand({
				id,
				name,
				checkCallback: (checking) => {
					const view = this.app.workspace.getActiveViewOfType(TategakiView);
					if (!view || !view.editor) return false;
					if (!checking) fn(view);
					return true;
				},
			});
		viewCommand('toggle-preview', 'プレビューの切り替え', (v) => v.togglePreview());
		viewCommand('insert-ruby', 'ルビをつける', (v) => v.editor.insertRuby());
		viewCommand('insert-emphasis', '傍点をつける', (v) => v.editor.insertEmphasis());

		this.registerEvent(
			this.app.workspace.on('file-menu', (menu, file) => {
				if (!file || file.extension !== 'md') return;
				menu.addItem((item) =>
					item
						.setTitle('縦書きで開く')
						.setIcon(ICON)
						.onClick(() => this.openInVertical(this.app.workspace.getLeaf(false), file))
				);
			})
		);

		this.registerEvent(
			this.app.workspace.on('file-open', (file) => {
				if (!this.settings.autoOpen || !file || file.extension !== 'md') return;
				if (this.skipAuto.has(file.path)) return;
				const fm = this.app.metadataCache.getFileCache(file);
				const props = fm && fm.frontmatter;
				if (!props) return;
				const css = props.cssclasses || props.cssclass;
				const wants = props.tategaki === true || props.tategaki === 'true' || (Array.isArray(css) ? css.includes('tategaki') : css === 'tategaki');
				if (!wants) return;
				const view = this.app.workspace.getActiveViewOfType(MarkdownView);
				if (view && view.file === file) this.openInVertical(view.leaf, file);
			})
		);

		this.addSettingTab(new TategakiSettingTab(this.app, this));
	}

	async openInVertical(leaf, file) {
		this.skipAuto.delete(file.path);
		await leaf.setViewState({ type: VIEW_TYPE, state: { file: file.path }, active: true });
	}

	async openInMarkdown(leaf) {
		const view = leaf.view;
		if (!(view instanceof TategakiView) || !view.file) return;
		const path = view.file.path;
		view.flushSave();
		this.skipAuto.add(path);
		await leaf.setViewState({ type: 'markdown', state: { file: path }, active: true });
	}

	async loadSettings() {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
	}

	async saveSettings() {
		await this.saveData(this.settings);
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
			if (leaf.view instanceof TategakiView) leaf.view.applySettings();
		}
	}
}

module.exports = TategakiWriterPlugin;
module.exports.default = TategakiWriterPlugin;
