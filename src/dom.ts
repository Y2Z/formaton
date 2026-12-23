import { CharSet } from './charset.js';
import { integerRangePattern } from './range.js';
import { compile, FormatonSyntaxError, FormatonUnsupportedError, type Formaton } from './formaton.js';

export type FieldElement = HTMLInputElement | HTMLTextAreaElement;

export interface AttachOptions {
  /** Use this pattern instead of the element's `pattern` attribute or type. */
  pattern?: string;
  /**
   * Placeholder to set when the element has none. `auto` (default) uses a
   * mask such as "(___) ___-____" when every value has that shape (fixed
   * length, with fixed characters at the same positions), and leaves the
   * placeholder alone otherwise: a mask for varying lengths would mislead.
   */
  placeholder?: 'auto' | 'mask' | 'example' | false;
  /** Stand-in character for masks. Default "_". */
  maskChar?: string;
  /**
   * Show the remaining mask as live ghost text after the user's partial value
   * (e.g. `(212) ` followed by faded `___-____`, dynamically adapting to the
   * current branch). Default false.
   */
  ghostMask?: boolean;
  /**
   * Infer `inputmode` (numeric/decimal/tel) and `autocapitalize` from the
   * pattern when the element does not already specify them. Default true.
   */
  inputMode?: boolean;
  /**
   * Set `maxlength` from the pattern when the element has none. Default
   * false: formaton already enforces the length, and at `maxlength` browsers
   * swallow keystrokes and truncate pastes before formaton can see them.
   */
  maxLength?: boolean;
  /**
   * Fill in the characters every value starts with ("+1 (") on focus, keep
   * them while the field has focus, and clear them on blur if nothing else
   * was typed. Default true.
   */
  prefix?: boolean;
  /**
   * Insert a unique separator (`:`, `.`, ` `, `-`, `/`) when a typed character
   * cannot fit directly (e.g. `130pm` -> `1:30PM`, `256` -> `25.6`, `m11aa` ->
   * `M1 1AA`). Default true.
   */
  smartSeparators?: boolean;
  /**
   * On paste or autofill, trim stray surrounding whitespace and allow dropping
   * mismatched punctuation delimiters (e.g. pasting `212-555-1234`,
   * `4111-1111-1111-1111`, `00-1a-2b-3c-4d-5e`, or `"  0x...  "`). Default true.
   */
  forgivingPaste?: boolean;
  /**
   * What typing in the middle of a value does to the characters after the caret:
   * - `overwrite`: each typed character replaces the next one, like a paper form
   * - `shift`: the rest moves along to make room; what no longer fits is lost
   * - `truncate`: everything after the caret is cleared, to be typed again
   * - `auto` (default): `shift` while the field still has room, `overwrite` once
   *   it is filled
   * Deleting always pulls the rest back, except in `truncate` mode.
   */
  editMode?: 'auto' | 'overwrite' | 'shift' | 'truncate';
  /**
   * Type out characters formaton adds at the end of the value (separators,
   * completed words like "January", a "+1 (" prefix) one by one, very fast,
   * so the user sees them arrive. `true` (default): 15 ms per character, at
   * most 200 ms in all; a number: milliseconds per character; `false`: off.
   * Off when the user prefers reduced motion. Any key, click or paste
   * finishes it at once, so it never slows typing down.
   */
  animate?: boolean | number;
  /** Move focus to the next field once this one is filled. Default false. */
  autoAdvance?: boolean;
  /** Move focus to the previous field when Backspace is pressed on an empty field. Default false. */
  autoRetreat?: boolean;
  /**
   * Fires whenever the binding's value changes (typing, paste, deletion, undo,
   * animation completion, blur prefix cleanup, reset, or `rawValue = ...`).
   */
  onChange?: (value: string, binding: Binding) => void;
  /**
   * The value has become a valid, complete match: "123" or "1234" for a CVV,
   * "12345" or "12345-6789" for a ZIP code. More may still follow.
   */
  onComplete?: (value: string, binding: Binding) => void;
  /**
   * The value is complete and nothing more can be typed: a full phone
   * number, a 4-digit CVV, but not five digits of a ZIP code that may still
   * get "-1234". This is when `autoAdvance` moves on.
   */
  onFilled?: (value: string, binding: Binding) => void;
  /** The user typed or pasted something that does not fit; `rejected` is that text. */
  onReject?: (rejected: string, binding: Binding) => void;
}

export interface Binding {
  readonly element: FieldElement;
  /** The compiled pattern, or null when the field gets no assistance. */
  readonly formaton: Formaton | null;
  /** What drives the field: typing assistance, a native widget, or nothing. */
  readonly kind: 'text' | 'number' | 'native' | 'none';
  /** Whether the value is a valid, complete match (see `onComplete`). */
  readonly complete: boolean;
  /** Whether the value is complete and cannot grow (see `onFilled`). */
  readonly filled: boolean;
  /** The value without the characters the pattern dictates; settable. */
  rawValue: string;
  /** Removes all listeners, overlays and attributes formaton added. */
  detach(): void;
}

export interface ObserverHandle {
  readonly bindings: Set<Binding>;
  disconnect(): void;
}

/** The email grammar from the HTML standard, as a pattern. */
export const EMAIL_PATTERN =
  "[a-zA-Z0-9.!#$%&'*+\\/=?\\^_`\\{\\|\\}~\\-]+@[a-zA-Z0-9](?:[a-zA-Z0-9\\-]{0,61}[a-zA-Z0-9])?" +
  '(?:\\.[a-zA-Z0-9](?:[a-zA-Z0-9\\-]{0,61}[a-zA-Z0-9])?)*';

/** Types the browser renders as its own widget: no typing assistance possible. */
const NATIVE_TYPES = new Set(['date', 'month', 'week', 'time', 'datetime-local']);
/** Native widget types whose ISO value starts with a 4-digit year. */
const YEAR_NATIVE_TYPES = new Set(['date', 'month', 'week', 'datetime-local']);
/** Types whose text formaton can edit. */
const TEXT_TYPES = new Set(['text', 'search', 'tel', 'url', 'email', 'password', 'textarea']);

const DIGITS_SET = CharSet.range(0x30, 0x39);
const UPPER_SET = CharSet.range(0x41, 0x5a);
const LOWER_SET = CharSet.range(0x61, 0x7a);
const NUMERIC_HINT_SET = CharSet.fromRanges([
  [0x30, 0x39],
  [0x2d, 0x2d], // -
  [0x20, 0x20], // space
]);
const DECIMAL_HINT_SET = CharSet.fromRanges([
  [0x30, 0x39],
  [0x2c, 0x2e], // , - .
]);
const TEL_MARKERS = CharSet.of(0x2b, 0x28, 0x29); // + ( )

const bindings = new WeakMap<FieldElement, Binding>();

/**
 * Characters formaton appended to complete a field just before autoAdvance
 * left it (the "M" of "9:30PM"). Typed into the next field right after, out
 * of habit, they are dropped instead of landing there.
 */
let carry = { text: '', until: 0 };
const CARRY_MS = 1500;
/** How long recently auto-inserted characters may be re-typed out of habit. */
const PENDING_MS = 1500;
/** Longest a typing animation may take, however many characters. */
const MAX_ANIMATION_MS = 200;
/** Maximum entries kept in each field's undo/redo history. */
const MAX_HISTORY = 100;

/**
 * Attaches to every `<input>` and `<textarea>` under `root`; returns the ones
 * that got assistance. `options` may be a function giving each element its
 * own options.
 */
export function attachAll(
  root: ParentNode = document,
  options: AttachOptions | ((el: FieldElement) => AttachOptions) = {},
): Binding[] {
  const out: Binding[] = [];
  for (const el of root.querySelectorAll<FieldElement>('input, textarea')) {
    const b = attach(el, typeof options === 'function' ? options(el) : options);
    if (b.kind === 'none') b.detach();
    else out.push(b);
  }
  return out;
}

/**
 * Attaches to all matching fields under `root` and watches for newly added
 * fields with a `MutationObserver` (useful in SPAs). Call `disconnect()` to
 * stop observing and detach every managed binding.
 */
export function observe(
  root: ParentNode = document,
  options: AttachOptions | ((el: FieldElement) => AttachOptions) = {},
): ObserverHandle {
  const managed = new Set<Binding>(attachAll(root, options));
  const tryAttach = (el: FieldElement) => {
    if (bindings.has(el)) return;
    const b = attach(el, typeof options === 'function' ? options(el) : options);
    if (b.kind === 'none') b.detach();
    else managed.add(b);
  };
  const mo = new MutationObserver((records) => {
    for (const rec of records) {
      for (const node of rec.addedNodes) {
        if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) {
          tryAttach(node);
        } else if (node instanceof Element) {
          for (const el of node.querySelectorAll<FieldElement>('input, textarea')) tryAttach(el);
        }
      }
      for (const node of rec.removedNodes) {
        const detachIfManaged = (el: FieldElement) => {
          const b = bindings.get(el);
          if (b && managed.has(b)) {
            b.detach();
            managed.delete(b);
          }
        };
        if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) {
          detachIfManaged(node);
        } else if (node instanceof Element) {
          for (const el of node.querySelectorAll<FieldElement>('input, textarea')) detachIfManaged(el);
        }
      }
    }
  });
  const target = root instanceof Document ? root.documentElement : root;
  if (target) mo.observe(target, { childList: true, subtree: true });
  return {
    bindings: managed,
    disconnect() {
      mo.disconnect();
      for (const b of managed) b.detach();
      managed.clear();
    },
  };
}

/** Prefix of the HTML attributes that set options per element. */
export const ATTRIBUTE_PREFIX = 'data-formaton-';

/**
 * Options set in the element's HTML, which win over the ones passed in:
 * data-formaton-prefix="false", data-formaton-animate="30",
 * data-formaton-auto-advance, data-formaton-auto-retreat,
 * data-formaton-edit-mode="shift", data-formaton-placeholder="mask",
 * data-formaton-ghost-mask, data-formaton-input-mode="false",
 * data-formaton-smart-separators="false", data-formaton-forgiving-paste="false",
 * data-formaton-mask-char="#", data-formaton-max-length,
 * data-formaton-pattern="..." (for a textarea).
 */
export function attributeOptions(el: Element): AttachOptions {
  const out: AttachOptions = {};
  const get = (name: string) => el.getAttribute(ATTRIBUTE_PREFIX + name);
  const flag = (v: string | null): boolean | undefined => {
    if (v === null) return undefined;
    const s = v.trim().toLowerCase();
    return s === '' || s === 'true' || s === 'on' || s === 'yes' || s === '1';
  };
  const prefix = flag(get('prefix'));
  if (prefix !== undefined) out.prefix = prefix;
  const advance = flag(get('auto-advance'));
  if (advance !== undefined) out.autoAdvance = advance;
  const retreat = flag(get('auto-retreat'));
  if (retreat !== undefined) out.autoRetreat = retreat;
  const maxLength = flag(get('max-length'));
  if (maxLength !== undefined) out.maxLength = maxLength;
  const ghostMask = flag(get('ghost-mask'));
  if (ghostMask !== undefined) out.ghostMask = ghostMask;
  const inputMode = flag(get('input-mode'));
  if (inputMode !== undefined) out.inputMode = inputMode;
  const smartSeparators = flag(get('smart-separators'));
  if (smartSeparators !== undefined) out.smartSeparators = smartSeparators;
  const forgivingPaste = flag(get('forgiving-paste'));
  if (forgivingPaste !== undefined) out.forgivingPaste = forgivingPaste;
  const animate = get('animate');
  if (animate !== null) {
    const trimmed = animate.trim();
    out.animate = /^\d+(\.\d+)?$/.test(trimmed) ? Number(trimmed) : (flag(trimmed) as boolean);
  }
  const editMode = get('edit-mode')?.trim().toLowerCase();
  if (editMode === 'auto' || editMode === 'overwrite' || editMode === 'shift' || editMode === 'truncate') {
    out.editMode = editMode;
  }
  const placeholder = get('placeholder');
  if (placeholder !== null) {
    const p = placeholder.trim().toLowerCase();
    if (p === 'auto' || p === 'mask' || p === 'example') out.placeholder = p;
    else if (flag(placeholder) === false) out.placeholder = false;
  }
  const maskChar = get('mask-char');
  if (maskChar) out.maskChar = maskChar;
  const pattern = get('pattern');
  if (pattern !== null) out.pattern = pattern;
  return out;
}

/**
 * Attaches formaton to an `<input>` or `<textarea>`. The pattern comes from
 * `options.pattern`, then the `pattern` attribute, then the type: `email`,
 * `number` with integer `min`/`max`, and the date and time types.
 * Attaching twice returns the existing binding. `data-formaton-*` attributes
 * on the element override `options` (see `attributeOptions`).
 */
export function attach(el: FieldElement, passed: AttachOptions = {}): Binding {
  const existing = bindings.get(el);
  if (existing) return existing;
  const options: AttachOptions = { ...passed, ...attributeOptions(el) };

  const type = el instanceof HTMLTextAreaElement ? 'textarea' : (el.type || 'text').toLowerCase();
  const pattern = options.pattern ?? el.getAttribute('pattern') ?? defaultPattern(el, type);
  let v: Formaton | null = null;
  if (pattern !== null) {
    try {
      v = compile(pattern);
    } catch (e) {
      // Browsers ignore invalid patterns, and some valid ones we cannot model.
      if (!(e instanceof FormatonSyntaxError || e instanceof FormatonUnsupportedError)) throw e;
    }
  }

  let kind: Binding['kind'] = 'none';
  if (NATIVE_TYPES.has(type)) kind = 'native';
  else if (v && type === 'number') kind = 'number';
  else if (v && TEXT_TYPES.has(type)) kind = 'text';

  const cleanup: Array<() => void> = [];
  const listen = <K extends keyof HTMLElementEventMap>(name: K, fn: (ev: HTMLElementEventMap[K]) => void) => {
    el.addEventListener(name, fn as EventListener);
    cleanup.push(() => el.removeEventListener(name, fn as EventListener));
  };

  const isActive = (): boolean => {
    const root = el.getRootNode();
    return (root instanceof Document || root instanceof ShadowRoot ? root.activeElement : document.activeElement) === el;
  };
  const isEditable = (): boolean => !el.disabled && !(el as HTMLInputElement).readOnly;

  let filled = false;
  let complete = false;
  /** Separators formaton just inserted, ending at `at`, which the user may type over once. */
  let pending = { text: '', at: -1, until: 0 };
  /** Hook overridden per kind so `binding.rawValue = ...` safely syncs internal state. */
  let syncAfterRawSet = (_value: string) => {};

  const isComplete = (value: string): boolean => {
    if (kind === 'native') return isFilled(value);
    return !!v && value !== '' && v.test(value);
  };

  const isFilled = (value: string): boolean => {
    if (kind === 'native') {
      // Chrome reports a partly typed year as "0002-12-31", "0020-12-31", ...
      // Only apply this guard to year-prefixed widgets, not `type="time"` (00:00..09:59).
      return value !== '' && el.validity.valid && (!YEAR_NATIVE_TYPES.has(type) || !/^0/.test(value));
    }
    return !!v && v.test(value) && (v.allowedNext(value)?.isEmpty ?? true);
  };

  const binding: Binding = {
    element: el,
    formaton: kind === 'native' ? null : v,
    kind,
    get complete() {
      return complete;
    },
    get filled() {
      return filled;
    },
    get rawValue() {
      return v && kind === 'text' ? v.unformat(el.value) : el.value;
    },
    set rawValue(raw: string) {
      const nextVal = v && kind === 'text' ? v.format(raw).value : raw;
      el.value = nextVal;
      syncAfterRawSet(nextVal);
      filled = isFilled(nextVal);
      complete = isComplete(nextVal);
      options.onChange?.(nextVal, binding);
    },
    detach() {
      for (const fn of cleanup.splice(0)) fn();
      bindings.delete(el);
    },
  };
  bindings.set(el, binding);

  /**
   * Updates `complete` and `filled`. onFilled fires when the value becomes filled,
   * and also when the user re-types the end of a filled value (fixing its last
   * character), so autoAdvance moves on just like the first time.
   */
  const fill = (value: string, atEnd: boolean, typedAtEnd = false, skipAdvance = false) => {
    const nowComplete = isComplete(value);
    if (nowComplete && !complete) {
      complete = true;
      options.onComplete?.(value, binding);
    }
    complete = nowComplete;
    const now = isFilled(value);
    if (now && (!filled || (typedAtEnd && atEnd))) {
      filled = true;
      options.onFilled?.(value, binding);
      if (options.autoAdvance && !skipAdvance && atEnd && isActive()) {
        carry = { text: pending.at === el.value.length ? pending.text : '', until: Date.now() + CARRY_MS };
        focusNext(el);
      }
    }
    filled = now;
  };

  const onFormReset = (cb: () => void) => {
    const form = el.form;
    if (!form) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const handler = () => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        cb();
      }, 0);
    };
    form.addEventListener('reset', handler);
    cleanup.push(() => {
      form.removeEventListener('reset', handler);
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    });
  };

  if (kind === 'native') {
    filled = isFilled(el.value);
    complete = isComplete(el.value);
    listen('input', () => {
      fill(el.value, true);
      options.onChange?.(el.value, binding);
    });
    onFormReset(() => {
      filled = isFilled(el.value);
      complete = isComplete(el.value);
      options.onChange?.(el.value, binding);
    });
    return binding;
  }
  if (kind === 'none' || !v) return binding;
  const vx = v;

  // ---- attributes ----------------------------------------------------------

  const setAttr = (name: string, value: string) => {
    el.setAttribute(name, value);
    cleanup.push(() => {
      if (el.getAttribute(name) === value) el.removeAttribute(name);
    });
  };
  if (kind === 'text') {
    const maskChar = options.maskChar ?? '_';
    if (!el.hasAttribute('placeholder') && options.placeholder !== false) {
      const mode = options.placeholder ?? 'auto';
      let text: string | null = null;
      if (mode === 'auto') text = vx.fixedMask(maskChar);
      else if (mode === 'mask') text = vx.mask('', { char: maskChar });
      else if (mode === 'example') text = vx.example();
      if (text) setAttr('placeholder', text);
    }
    const max = vx.maxLength();
    if (options.maxLength && !el.hasAttribute('maxlength') && max !== null && max !== Infinity) {
      setAttr('maxlength', String(max));
    }
    if ((options.inputMode ?? true) && el instanceof HTMLInputElement && (type === 'text' || type === 'tel' || type === 'search')) {
      const choices = vx.choiceAlphabet();
      if (!choices.isEmpty) {
        if (!el.hasAttribute('inputmode')) {
          if (choices.minus(NUMERIC_HINT_SET).isEmpty && !choices.intersect(DIGITS_SET).isEmpty) {
            const isTel = !vx.alphabet().intersect(TEL_MARKERS).isEmpty;
            setAttr('inputmode', isTel ? 'tel' : 'numeric');
          } else if (choices.minus(DECIMAL_HINT_SET).isEmpty && !choices.intersect(DIGITS_SET).isEmpty) {
            setAttr('inputmode', 'decimal');
          }
        }
        if (!el.hasAttribute('autocapitalize')) {
          const hasUpper = !choices.intersect(UPPER_SET).isEmpty;
          const hasLower = !choices.intersect(LOWER_SET).isEmpty;
          if (hasUpper && !hasLower) setAttr('autocapitalize', 'characters');
          else if (hasLower && !hasUpper) setAttr('autocapitalize', 'none');
        }
      }
    }
  }

  // ---- number fields: no caret control, so only accept or revert ----------------

  if (kind === 'number') {
    let last = vx.isPrefix(el.value) ? el.value : '';
    filled = isFilled(last);
    complete = isComplete(last);
    syncAfterRawSet = (val) => {
      last = vx.isPrefix(val) ? val : '';
    };
    const alphabet = vx.alphabet();
    listen('beforeinput', (ev) => {
      if (!isEditable()) return;
      if (swallowCarry(ev)) return;
      const data = ev.data ?? ev.dataTransfer?.getData('text/plain') ?? null;
      if (!data || !ev.inputType.startsWith('insert')) return;
      if ([...data].some((c) => !alphabet.has(c.codePointAt(0)!))) {
        ev.preventDefault();
        options.onReject?.(data, binding);
      }
    });
    listen('paste', (ev) => {
      if (!isEditable()) return;
      const raw = ev.clipboardData?.getData('text/plain');
      if (raw == null) return;
      const forgiving = options.forgivingPaste ?? true;
      const cleaned = forgiving ? raw.trim() : raw;
      if (cleaned !== '' && [...cleaned].every((c) => alphabet.has(c.codePointAt(0)!)) && vx.isPrefix(cleaned)) {
        if (cleaned !== raw) {
          ev.preventDefault();
          el.value = cleaned;
          last = cleaned;
          fill(cleaned, true);
          options.onChange?.(cleaned, binding);
        }
        return;
      }
      ev.preventDefault();
      options.onReject?.(raw, binding);
    });
    listen('input', () => {
      if (!isEditable()) return;
      const value = el.value;
      if (value === '' && el.validity.badInput) {
        options.onReject?.('', binding);
        el.value = last;
        return;
      }
      if (value !== '' && !vx.isPrefix(value)) {
        // Keep the longest valid prefix if rapid typing sent multiple digits at once.
        const fixed = vx.fix(value, { caseFix: false, insertForced: false });
        if (fixed.value.length > last.length) {
          el.value = fixed.value;
          last = fixed.value;
          options.onReject?.(fixed.rejected, binding);
          fill(fixed.value, true);
          options.onChange?.(fixed.value, binding);
          return;
        }
        options.onReject?.(value.startsWith(last) ? value.slice(last.length) : value, binding);
        el.value = last;
        return;
      }
      last = value;
      fill(value, true);
      options.onChange?.(value, binding);
    });
    onFormReset(() => {
      last = vx.isPrefix(el.value) ? el.value : '';
      filled = isFilled(last);
      complete = isComplete(last);
      options.onChange?.(el.value, binding);
    });
    return binding;
  }

  // ---- text fields ------------------------------------------------------------

  const prefixOn = options.prefix ?? true;
  const smartSeparators = options.smartSeparators ?? true;
  const forgivingPaste = options.forgivingPaste ?? true;
  const maskChar = options.maskChar ?? '_';
  let before = { value: el.value, start: el.value.length, end: el.value.length };
  let composing = false;
  let dispatching = false;
  let focusTimer: ReturnType<typeof setTimeout> | null = null;

  interface Snapshot {
    value: string;
    start: number;
    end: number;
  }
  const undoStack: Snapshot[] = [];
  const redoStack: Snapshot[] = [];
  const pushUndo = (s: Snapshot) => {
    const top = undoStack[undoStack.length - 1];
    if (top && top.value === s.value && top.start === s.start && top.end === s.end) return;
    undoStack.push(s);
    if (undoStack.length > MAX_HISTORY) undoStack.shift();
    redoStack.length = 0;
  };

  // ---- ghost mask overlay -----------------------------------------------------

  let ghostEl: HTMLDivElement | null = null;
  let ghostTyped: HTMLSpanElement | null = null;
  let ghostRest: HTMLSpanElement | null = null;
  const isInsideFixed = (): boolean => {
    for (let p: Element | null = el; p; p = p.parentElement) {
      if (getComputedStyle(p).position === 'fixed') return true;
    }
    return false;
  };
  const updateGhost = () => {
    if (!ghostEl || !ghostTyped || !ghostRest) return;
    const val = el.value;
    if (
      val === '' ||
      type === 'password' ||
      el instanceof HTMLTextAreaElement ||
      el.scrollWidth > el.clientWidth + 1
    ) {
      ghostEl.style.display = 'none';
      return;
    }
    const m = vx.mask(val, { char: maskChar });
    if (!m || !m.startsWith(val) || m.length <= val.length) {
      ghostEl.style.display = 'none';
      return;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) {
      ghostEl.style.display = 'none';
      return;
    }
    const cs = getComputedStyle(el);
    const fixed = isInsideFixed();
    ghostEl.style.position = fixed ? 'fixed' : 'absolute';
    ghostEl.style.display = 'flex';
    if (fixed) {
      ghostEl.style.left = `${rect.left}px`;
      ghostEl.style.top = `${rect.top}px`;
    } else {
      // Document/containing-block coordinates lock the overlay to the same GPU
      // scroll layer as the input (avoiding iOS Safari visualViewport drift and
      // momentum-scroll lag caused by position:fixed).
      const cb = ghostEl.offsetParent;
      let originLeft: number;
      let originTop: number;
      if (!cb || cb === document.documentElement || (cb === document.body && getComputedStyle(cb).position === 'static')) {
        const docRect = document.documentElement.getBoundingClientRect();
        originLeft = docRect.left;
        originTop = docRect.top;
      } else {
        const cbRect = cb.getBoundingClientRect();
        originLeft = cbRect.left + cb.clientLeft - cb.scrollLeft;
        originTop = cbRect.top + cb.clientTop - cb.scrollTop;
      }
      ghostEl.style.left = `${rect.left - originLeft}px`;
      ghostEl.style.top = `${rect.top - originTop}px`;
    }
    ghostEl.style.width = `${rect.width}px`;
    ghostEl.style.height = `${rect.height}px`;
    // Copy individual font properties: getComputedStyle().font is empty in Safari/Firefox.
    ghostEl.style.fontFamily = cs.fontFamily;
    ghostEl.style.fontSize = cs.fontSize;
    ghostEl.style.fontWeight = cs.fontWeight;
    ghostEl.style.fontStyle = cs.fontStyle;
    ghostEl.style.fontVariant = cs.fontVariant;
    ghostEl.style.letterSpacing = cs.letterSpacing;
    ghostEl.style.wordSpacing = cs.wordSpacing;
    ghostEl.style.textIndent = cs.textIndent;
    ghostEl.style.direction = cs.direction;
    ghostEl.style.paddingTop = cs.paddingTop;
    ghostEl.style.paddingRight = cs.paddingRight;
    ghostEl.style.paddingBottom = cs.paddingBottom;
    ghostEl.style.paddingLeft = cs.paddingLeft;
    ghostEl.style.borderTopWidth = cs.borderTopWidth;
    ghostEl.style.borderRightWidth = cs.borderRightWidth;
    ghostEl.style.borderBottomWidth = cs.borderBottomWidth;
    ghostEl.style.borderLeftWidth = cs.borderLeftWidth;
    ghostEl.style.borderRadius = cs.borderRadius;
    ghostEl.style.color = cs.color;
    ghostEl.style.justifyContent =
      cs.textAlign === 'center' ? 'center' : cs.textAlign === 'right' || cs.textAlign === 'end' ? 'flex-end' : 'flex-start';
    ghostEl.scrollLeft = el.scrollLeft;
    ghostTyped.textContent = val;
    ghostRest.textContent = m.slice(val.length);
  };

  if (options.ghostMask && el instanceof HTMLInputElement && type !== 'password') {
    ghostEl = document.createElement('div');
    ghostEl.setAttribute('aria-hidden', 'true');
    ghostEl.style.cssText =
      'position:absolute;pointer-events:none;user-select:none;-webkit-user-select:none;box-sizing:border-box;border-style:solid;border-color:transparent;background:transparent;white-space:pre;overflow:hidden;align-items:center;display:none;z-index:1;';
    ghostTyped = document.createElement('span');
    ghostTyped.style.cssText = 'visibility:hidden;white-space:pre;';
    ghostRest = document.createElement('span');
    ghostRest.style.cssText = 'opacity:0.38;white-space:pre;';
    ghostEl.append(ghostTyped, ghostRest);
    const mount = el.getRootNode() instanceof ShadowRoot ? (el.getRootNode() as ShadowRoot) : document.body;
    mount?.appendChild(ghostEl);
    const onLayoutChange = () => updateGhost();
    const onInnerScroll = (ev: Event) => {
      if (ev.target instanceof Element && ev.target !== document.documentElement && ev.target !== document.body && ev.target.contains(el)) {
        updateGhost();
      }
    };
    window.addEventListener('resize', onLayoutChange, { passive: true });
    window.visualViewport?.addEventListener('resize', onLayoutChange, { passive: true });
    document.addEventListener('scroll', onInnerScroll, { passive: true, capture: true });
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver === 'function') {
      ro = new ResizeObserver(onLayoutChange);
      ro.observe(el);
      const container = el.form ?? document.body;
      if (container && container !== el) ro.observe(container);
    }
    // Track CSS animations on the input (e.g. error shake) frame-by-frame so
    // the ghost mask moves in lockstep with translate/transform animations.
    let animCount = 0;
    let animRaf: number | null = null;
    const stopTrackAnim = () => {
      if (animRaf !== null) {
        cancelAnimationFrame(animRaf);
        animRaf = null;
      }
    };
    const trackAnim = () => {
      if (!ghostEl || animCount <= 0) {
        animRaf = null;
        return;
      }
      updateGhost();
      animRaf = requestAnimationFrame(trackAnim);
    };
    const onAnimStart = () => {
      animCount++;
      if (animRaf === null && ghostEl && el.value !== '') {
        animRaf = requestAnimationFrame(trackAnim);
      }
    };
    const onAnimEnd = () => {
      animCount = Math.max(0, animCount - 1);
      if (animCount === 0) {
        stopTrackAnim();
        updateGhost();
      }
    };
    listen('animationstart', onAnimStart);
    listen('animationend', onAnimEnd);
    listen('animationcancel', onAnimEnd);
    cleanup.push(() => {
      stopTrackAnim();
      ro?.disconnect();
      window.removeEventListener('resize', onLayoutChange);
      window.visualViewport?.removeEventListener('resize', onLayoutChange);
      document.removeEventListener('scroll', onInnerScroll, true);
      ghostEl?.remove();
      ghostEl = null;
    });
  }

  /** The selection, or null where the element has no selection API (type=email). */
  const selection = (): [number, number] | null => {
    try {
      const s = el.selectionStart;
      const e = el.selectionEnd;
      if (s !== null && e !== null) return [s, e];
    } catch {
      // type=email
    }
    return null;
  };
  const setCaret = (pos: number) => {
    try {
      el.setSelectionRange(pos, pos);
    } catch {
      // type=email has no selection API, and setting its value moves the
      // caret to the end. Only flip type when placing the caret before the end.
      if (el instanceof HTMLInputElement && pos < el.value.length) {
        const prevType = el.type;
        try {
          el.type = 'text';
          el.setSelectionRange(pos, pos);
        } finally {
          el.type = prevType;
        }
      }
    }
  };
  const snapshot = (caret: number) => {
    before = { value: el.value, start: caret, end: caret };
  };

  const apply = (value: string, caret: number, selectionEnd = caret) => {
    const changed = el.value !== value;
    if (changed) el.value = value;
    // Without a selection API we only know roughly where an edit happened
    // ("comm" + "m": which "m"?). If formaton left the value as the browser made
    // it, the browser's caret is right, so leave it alone.
    if (isActive() && (changed || selection() !== null)) {
      if (selectionEnd !== caret) {
        try {
          el.setSelectionRange(caret, selectionEnd);
        } catch {
          setCaret(caret);
        }
      } else {
        setCaret(caret);
      }
    }
    before = { value, start: caret, end: selectionEnd };
    updateGhost();
  };

  const dispatchInputEvent = () => {
    dispatching = true;
    try {
      el.dispatchEvent(new Event('input', { bubbles: true }));
    } finally {
      dispatching = false;
    }
  };

  const editMode = (wasFilled: boolean): 'overwrite' | 'shift' | 'truncate' => {
    const mode = options.editMode ?? 'auto';
    if (mode !== 'auto') return mode;
    // Room left: make room. Nothing left to add: replace.
    return wasFilled ? 'overwrite' : 'shift';
  };

  /** UTF-16 [start, end) of each character of `s`, and whether formaton inserted it by itself. */
  const charSpans = (s: string): Array<{ start: number; end: number; auto: boolean }> => {
    const auto = vx.autoChars(s);
    const out: Array<{ start: number; end: number; auto: boolean }> = [];
    let at = 0;
    let i = 0;
    for (const ch of s) {
      out.push({ start: at, end: at + ch.length, auto: auto[i++] });
      at += ch.length;
    }
    return out;
  };

  /** Moves `caret` past separators formaton inserts, so typing continues at the next choice. */
  const skipAuto = (s: string, caret: number): number => {
    for (const c of charSpans(s)) if (c.start === caret && c.auto) caret = c.end;
    return caret;
  };

  /**
   * [p, q] for an edit that ends at the caret: old = value[0, p) + removed +
   * value[caret..], value = value[0, p) + inserted + value[caret..]. Null if
   * that does not fit, or the caret cannot be read (type=email).
   */
  const anchored = (old: string, value: string): [number, number] | null => {
    const sel = selection();
    if (!sel) return null;
    const c = sel[1];
    const p = Math.min(c, before.start);
    const q = value.length - c;
    if (p + q > old.length || !old.startsWith(value.slice(0, p)) || !old.endsWith(value.slice(c))) return null;
    return [p, q];
  };

  const applyHistory = (from: Snapshot[], to: Snapshot[]): boolean => {
    const entry = from.pop();
    if (!entry) return false;
    cancelAnim();
    const curSel = selection() ?? [el.value.length, el.value.length];
    to.push({ value: el.value, start: curSel[0], end: curSel[1] });
    pending = { text: '', at: -1, until: 0 };
    apply(entry.value, entry.start, entry.end);
    complete = isComplete(entry.value);
    filled = isFilled(entry.value);
    options.onChange?.(entry.value, binding);
    dispatchInputEvent();
    return true;
  };

  const handle = (inputType: string) => {
    const value = el.value;
    const old = before.value;
    const wasFilled = isFilled(old);

    if (inputType === 'historyUndo') {
      if (applyHistory(undoStack, redoStack)) return;
    } else if (inputType === 'historyRedo') {
      if (applyHistory(redoStack, undoStack)) return;
    }

    // What changed: old = head + removed + tail, value = head + inserted + tail.
    let p: number;
    let q: number;
    const { start, end } = before;
    let anc: [number, number] | null = null;
    if (
      value.length >= start + (old.length - end) &&
      value.startsWith(old.slice(0, start)) &&
      value.endsWith(old.slice(end))
    ) {
      p = start;
      q = old.length - end;
    } else if ((anc = anchored(old, value))) {
      // The browser's caret after the edit marks where it happened. Comparing
      // strings alone cannot tell which "2" of "22:2" a Backspace removed.
      [p, q] = anc;
    } else {
      p = 0;
      while (p < old.length && p < value.length && old[p] === value[p]) p++;
      q = 0;
      while (q < old.length - p && q < value.length - p && old[old.length - 1 - q] === value[value.length - 1 - q]) q++;
    }
    const inserted = value.slice(p, value.length - q);
    let head = old.slice(0, p);
    let tailStart = old.length - q;

    let result: string;
    let caret: number;
    let typedAtEnd = false;
    /** Where characters formaton appended at the end start, to type them out. */
    let animateFrom = -1;
    if (inserted !== '') {
      const auto = pending.at === p && tailStart === p && Date.now() <= pending.until ? pending.text : '';
      pending = { text: '', at: -1, until: 0 };
      // Separators or auto-completed text formaton just put before the caret may
      // be typed once more out of habit (case-insensitively).
      if (auto && inserted.length <= auto.length) {
        const autoLow = auto.toLowerCase();
        const insLow = inserted.toLowerCase();
        if (autoLow.startsWith(insLow) || autoLow.endsWith(insLow)) {
          pending = {
            text: autoLow.startsWith(insLow) ? auto.slice(inserted.length) : '',
            at: p,
            until: Date.now() + PENDING_MS,
          };
          apply(old, p);
          return;
        }
      }
      // Separators ahead of the caret are stepped over ("12|:54" + ":").
      if (tailStart === p && old.startsWith(inserted, p)) {
        const ahead = charSpans(old).filter((c) => c.start >= p && c.end <= p + inserted.length);
        if (ahead.length && ahead.every((c) => c.auto)) {
          apply(old, p + inserted.length);
          return;
        }
      }
      const fixOpts = { insertSeparators: smartSeparators };
      const count = (s: string) => Array.from(vx.unformat(s)).length;
      const isPasteLike =
        forgivingPaste &&
        (inputType === 'insertFromPaste' ||
          inputType === 'insertReplacementText' ||
          inputType === 'insertFromDrop' ||
          (inputType === '' && inserted.length > 1));

      let ins = inserted;
      if (isPasteLike) {
        const trimmed = ins.trim();
        if (trimmed && trimmed !== ins) {
          // Only drop outer whitespace when the strict input doesn't fit as-is.
          if (vx.fix(head + ins, fixOpts).rejected) ins = trimmed;
        }
      }

      let placed = vx.fix(head + ins, fixOpts);
      let typed = count(placed.value) - count(head);

      // A paste may repeat separators the field already shows ("+1 (" + "+1 212...").
      if (placed.rejected) {
        const base = vx.trimForced(head);
        const alt = vx.fix(base + ins, fixOpts);
        const altTyped = count(alt.value) - count(base);
        if (altTyped > typed) {
          placed = alt;
          typed = altTyped;
        }
      }

      // Variable-length segment backtracking (e.g. UK postcode "M11 " + "a" -> "M1 1A").
      if (placed.rejected && smartSeparators && head !== '') {
        const rawHead = vx.unformat(head);
        const reflow = vx.fix(rawHead + ins, fixOpts);
        const reflowTyped = count(reflow.value) - count(head);
        if (!reflow.rejected && reflowTyped > typed) {
          placed = reflow;
          typed = reflowTyped;
        }
      }

      // On paste/autofill, allow dropping mismatched punctuation delimiters
      // (e.g. "212-555-1234", "4111-1111-1111-1111", "00-1a-2b-3c-4d-5e").
      let suppressedDelimiterReject = false;
      if (placed.rejected && isPasteLike) {
        const candidates = [head, vx.trimForced(head)];
        for (const base of candidates) {
          const alt = vx.fix(base + ins, { ...fixOpts, dropDelimiters: true });
          const altTyped = count(alt.value) - count(base);
          if (altTyped > typed) {
            placed = alt;
            typed = altTyped;
            // If every rejected char was a dropped delimiter (no misfitting word chars),
            // treat the paste as clean rather than shaking as rejected.
            suppressedDelimiterReject =
              alt.rejected !== '' && Array.from(alt.rejected).every((c) => !/[\p{L}\p{N}]/u.test(c));
          }
        }
      }

      if (placed.rejected && !suppressedDelimiterReject) options.onReject?.(placed.rejected, binding);
      if (typed <= 0 && (placed.rejected || (tailStart === p && placed.value === head))) {
        // Nothing fitting got in: keep the old value, and the selection it
        // would have replaced. Only fitting characters replace anything.
        if (tailStart > p) apply(old, before.start, before.end);
        else apply(old, p);
        return;
      }
      // Otherwise the user added characters, or a separator that was not
      // there yet (the optional "-" of a ZIP+4 code). The rest of the old
      // value is re-flowed from the characters the user chose.
      let tail = Array.from(vx.unformat(old, tailStart));
      const mode = editMode(wasFilled);
      if (mode === 'truncate') tail = [];
      else if (mode === 'overwrite' && tailStart === p) tail = tail.slice(Math.max(typed, 0));
      result = vx.fix(placed.value + tail.join(''), { drop: true, insertSeparators: smartSeparators }).value;
      caret = result.startsWith(placed.value) ? skipAuto(result, placed.value.length) : result.length;
      // Separators the value now needs at its end come back wherever the
      // caret is: replacing the "2" of "+1 (234) " keeps the ") ".
      const atEnd = caret === result.length;
      if (atEnd) animateFrom = result.length;
      result += vx.forced(result);
      if (atEnd) caret = result.length;
      if (result.startsWith(placed.value) && caret > placed.value.length) {
        pending = { text: result.slice(placed.value.length, caret), at: caret, until: Date.now() + PENDING_MS };
      }
      typedAtEnd = true;
    } else if (tailStart > p) {
      pending = { text: '', at: -1, until: 0 };
      const pfx = prefixOn ? vx.prefix() : '';
      // Deleting only separators formaton inserted would change nothing: take
      // the next chosen character with them, in the direction of the deletion.
      const spans = charSpans(old);
      const removed = spans.filter((c) => c.start >= p && c.end <= tailStart);
      if (removed.length && removed.every((c) => c.auto)) {
        if (/Forward/.test(inputType)) {
          const next = spans.find((c) => c.start >= tailStart && !c.auto);
          if (next) tailStart = next.end;
        } else {
          const prev = spans.filter((c) => c.end <= p && !c.auto).pop();
          if (prev) {
            head = old.slice(0, prev.start);
          } else {
            // Backspacing inside the leading prefix: keep the caret at the end of the prefix.
            if (options.autoRetreat && vx.unformat(old) === '') {
              apply(old, Math.max(pfx.length, p));
              focusPrev(el);
              return;
            }
            apply(old, Math.max(pfx.length, p));
            return;
          }
        }
      }
      // Separators the user would get back on typing the next character stay
      // ("1QWS1-1" minus "1" is "1QWS1-"); optional ones do not.
      const tailRaw = options.editMode === 'truncate' ? '' : vx.unformat(old, tailStart);
      result = vx.fix(head + tailRaw, { drop: true }).value;
      // Separators the rest now needs come back, as they would when typing:
      // "22:2" minus the first "2" is "22:".
      result += vx.forced(result);
      // The caret stays where the deletion happened (Delete never moves it),
      // without drifting backwards into an active prefix on Backspace.
      caret = Math.min(head.length, result.length);
      if (!/Forward/.test(inputType) && pfx && result.startsWith(pfx) && head.length < pfx.length && vx.unformat(head) === '') {
        caret = pfx.length;
      }
    } else {
      // Nothing we can attribute (e.g. a sanitized type=email value).
      result = vx.fix(value, { drop: true }).value;
      caret = result.length;
    }

    if (prefixOn && result === '' && isActive()) {
      result = vx.prefix();
      caret = result.length;
      // Never animate re-inserting the prefix after a deletion.
      if (inserted === '') animateFrom = -1;
      else animateFrom = 0;
    }
    if (result !== old) {
      pushUndo({ value: old, start: before.start, end: before.end });
    }
    const atEnd = caret === result.length;
    const willAnimate = animateFrom >= 0 && result.length > animateFrom && delay() > 0 && isActive() && atEnd;
    typeOut(result, caret, animateFrom, (skipAdvance) => {
      fill(result, atEnd, typedAtEnd, skipAdvance);
      options.onChange?.(result, binding);
      if (willAnimate) dispatchInputEvent();
    });
  };

  // ---- typing animation ----------------------------------------------------------

  let anim: {
    final: string;
    caret: number;
    timer: ReturnType<typeof setTimeout>;
    done: (skipAdvance: boolean) => void;
  } | null = null;

  const delay = (): number => {
    const a = options.animate ?? true;
    if (a === false) return 0;
    if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) return 0;
    return a === true ? 15 : Math.max(0, a);
  };

  const cancelAnim = () => {
    if (!anim) return;
    clearTimeout(anim.timer);
    anim = null;
  };

  /** Ends a running animation at once: the full value, then what was waiting on it. */
  const finish = (skipAdvance = false) => {
    if (!anim) return;
    const a = anim;
    anim = null;
    clearTimeout(a.timer);
    apply(a.final, a.caret);
    a.done(skipAdvance);
  };

  /**
   * Shows `value`, typing out what follows `from` one character at a time
   * (from < 0: no animation), then calls `done`.
   */
  const typeOut = (value: string, caret: number, from: number, done: (skipAdvance: boolean) => void) => {
    finish();
    const chars = from >= 0 ? Array.from(value.slice(from)) : [];
    const ms = delay();
    if (!chars.length || !ms || !isActive() || caret !== value.length) {
      apply(value, caret);
      done(false);
      return;
    }
    const step = Math.min(ms, MAX_ANIMATION_MS / chars.length);
    let shown = from;
    let i = 0;
    apply(value.slice(0, from), from);
    const tick = () => {
      if (!anim) return;
      shown += chars[i++].length;
      el.value = value.slice(0, shown);
      setCaret(shown);
      updateGhost();
      if (i < chars.length) anim.timer = setTimeout(tick, step);
      else finish();
    };
    anim = { final: value, caret, timer: setTimeout(tick, step), done };
  };

  cleanup.push(() => {
    cancelAnim();
    if (focusTimer !== null) {
      clearTimeout(focusTimer);
      focusTimer = null;
    }
  });

  syncAfterRawSet = (val) => {
    cancelAnim();
    pending = { text: '', at: -1, until: 0 };
    snapshot(val.length);
    updateGhost();
  };

  listen('beforeinput', (ev) => {
    if (!isEditable()) return;
    finish();
    if (ev.inputType === 'historyUndo') {
      if (undoStack.length) {
        ev.preventDefault();
        applyHistory(undoStack, redoStack);
      }
      return;
    }
    if (ev.inputType === 'historyRedo') {
      if (redoStack.length) {
        ev.preventDefault();
        applyHistory(redoStack, undoStack);
      }
      return;
    }
    if (swallowCarry(ev)) return;
    const [s, e] = selection() ?? [el.value.length, el.value.length];
    before = { value: el.value, start: s, end: e };
  });
  // Moving the caret ends the chance to type over just-inserted separators.
  listen('keydown', (ev) => {
    if (!isEditable()) return;
    const mod = ev.metaKey || ev.ctrlKey;
    if (mod && !ev.altKey) {
      const k = ev.key.toLowerCase();
      if (k === 'z' && !ev.shiftKey) {
        finish();
        if (applyHistory(undoStack, redoStack)) ev.preventDefault();
        return;
      }
      if ((k === 'z' && ev.shiftKey) || (k === 'y' && ev.ctrlKey && !ev.metaKey)) {
        finish();
        if (applyHistory(redoStack, undoStack)) ev.preventDefault();
        return;
      }
    }
    // If Tab is pressed while a final animation is running, finish the value
    // without auto-advancing so Tab doesn't skip two fields.
    finish(ev.key === 'Tab');
    if (ev.key === 'Backspace' && options.autoRetreat) {
      const sel = selection();
      const pfx = prefixOn ? vx.prefix() : '';
      if (sel && sel[0] === sel[1] && sel[0] <= pfx.length && vx.unformat(el.value) === '') {
        ev.preventDefault();
        focusPrev(el);
        return;
      }
    }
    if (/^(Arrow|Home$|End$|Page)/.test(ev.key)) pending = { text: '', at: -1, until: 0 };
  });
  listen('mousedown', () => {
    finish();
    pending = { text: '', at: -1, until: 0 };
  });
  listen('compositionstart', () => {
    composing = true;
  });
  listen('compositionend', () => {
    composing = false;
    if (isEditable()) handle('insertCompositionText');
  });
  listen('input', (ev) => {
    if (dispatching || composing || (ev as InputEvent).isComposing || !isEditable()) return;
    handle((ev as InputEvent).inputType ?? '');
  });
  listen('focus', () => {
    if (!isEditable()) return;
    if (prefixOn && el.value === '') {
      const p = vx.prefix();
      if (p) {
        pending = { text: p, at: p.length, until: Date.now() + PENDING_MS };
        const animated = delay() > 0;
        if (!animated) {
          el.value = p;
          snapshot(p.length);
          updateGhost();
        }
        // A click places the caret after focus fires: start once that is done.
        if (focusTimer !== null) clearTimeout(focusTimer);
        focusTimer = setTimeout(() => {
          focusTimer = null;
          if (!isActive() || !isEditable()) return;
          if (!animated && el.value === p) setCaret(p.length);
          if (animated && el.value === '') typeOut(p, p.length, 0, () => {});
        });
      }
    }
    updateGhost();
  });
  listen('blur', () => {
    finish(true);
    if (isEditable() && prefixOn && el.value !== '' && vx.unformat(el.value) === '') {
      el.value = '';
      snapshot(0);
      complete = false;
      filled = false;
      options.onChange?.('', binding);
    }
    updateGhost();
  });
  onFormReset(() => {
    cancelAnim();
    pending = { text: '', at: -1, until: 0 };
    undoStack.length = 0;
    redoStack.length = 0;
    if (el.value !== '') {
      const r = vx.fix(el.value, { drop: true });
      if (r.value !== el.value) el.value = r.value;
    }
    snapshot(el.value.length);
    filled = isFilled(el.value);
    complete = isComplete(el.value);
    updateGhost();
    options.onChange?.(el.value, binding);
  });

  // An initial value that does not fit is repaired, not wiped.
  if (el.value !== '') {
    const r = vx.fix(el.value, { drop: true });
    if (r.value !== el.value) el.value = r.value;
  }
  snapshot(el.value.length);
  filled = isFilled(el.value);
  complete = isComplete(el.value);
  updateGhost();
  return binding;
}

/** Drops a keystroke that re-types what the previous field auto-completed. */
function swallowCarry(ev: InputEvent): boolean {
  if (!carry.text || Date.now() > carry.until || ev.inputType !== 'insertText' || !ev.data) {
    carry = { text: '', until: 0 };
    return false;
  }
  const typed = ev.data;
  const expected = carry.text.slice(0, typed.length);
  if (typed.toLowerCase() !== expected.toLowerCase()) {
    carry = { text: '', until: 0 };
    return false;
  }
  carry = { text: carry.text.slice(typed.length), until: carry.until };
  ev.preventDefault();
  return true;
}

function defaultPattern(el: FieldElement, type: string): string | null {
  if (type === 'email' && !(el as HTMLInputElement).multiple) return EMAIL_PATTERN;
  if (type === 'number') {
    const input = el as HTMLInputElement;
    const min = Number(input.min);
    const max = Number(input.max);
    const step = input.getAttribute('step');
    if (
      input.min !== '' &&
      input.max !== '' &&
      Number.isSafeInteger(min) &&
      Number.isSafeInteger(max) &&
      min <= max &&
      (step === null || step === '1')
    ) {
      return integerRangePattern(min, max);
    }
  }
  return null;
}

const FOCUSABLE =
  'a[href], area[href], button, input, select, textarea, iframe, summary, [tabindex], [contenteditable]:not([contenteditable="false"])';

function orderedTabbables(from: Element, root: ParentNode): HTMLElement[] {
  const all = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((e) => isTabbable(e) || e === from);
  // Positive tabindex values come first, in ascending order; then DOM order.
  return all
    .map((e, i) => ({ e, i, t: e.tabIndex }))
    .sort((a, b) => {
      const ka = a.t > 0 ? a.t : Infinity;
      const kb = b.t > 0 ? b.t : Infinity;
      return ka !== kb ? ka - kb : a.i - b.i;
    })
    .map((x) => x.e);
}

function moveFocus(from: Element, delta: 1 | -1, root?: ParentNode): HTMLElement | null {
  const scope = root ?? ((from.getRootNode() as Document | ShadowRoot) || document);
  const ordered = orderedTabbables(from, scope);
  const at = ordered.indexOf(from as HTMLElement);
  if (at < 0) return null;
  const activeHost = scope instanceof Document || scope instanceof ShadowRoot ? scope : document;
  for (let i = at + delta; i >= 0 && i < ordered.length; i += delta) {
    const target = ordered[i];
    if (isRadioSkipped(target, scope)) continue;
    target.focus();
    if (activeHost.activeElement === target) return target;
  }
  return null;
}

/**
 * Moves focus to the next element in tab order, like pressing Tab (scripts
 * cannot press Tab for real). Returns the newly focused element, or null.
 */
export function focusNext(from: Element, root?: ParentNode): HTMLElement | null {
  return moveFocus(from, 1, root);
}

/**
 * Moves focus to the previous element in tab order, like pressing Shift+Tab.
 * Returns the newly focused element, or null.
 */
export function focusPrev(from: Element, root?: ParentNode): HTMLElement | null {
  return moveFocus(from, -1, root);
}

function isTabbable(e: HTMLElement): boolean {
  if (e.tabIndex < 0) return false;
  if ((e as HTMLInputElement).disabled) return false;
  if (e instanceof HTMLInputElement && e.type === 'hidden') return false;
  if (e.closest('[inert], fieldset[disabled]')) return false;
  if (!e.getClientRects().length) return false;
  const vis = getComputedStyle(e).visibility;
  return vis !== 'hidden' && vis !== 'collapse';
}

/** Tab stops at one tabbable radio button per group: the checked one, or the first. */
function isRadioSkipped(e: HTMLElement, root: ParentNode): boolean {
  if (!(e instanceof HTMLInputElement) || e.type !== 'radio' || !e.name) return false;
  const scope = e.form ?? root;
  const group = [...scope.querySelectorAll<HTMLInputElement>('input[type="radio"]')].filter(
    (r) => r.name === e.name && isTabbable(r),
  );
  const stop = group.find((r) => r.checked) ?? group[0];
  return stop !== e;
}
