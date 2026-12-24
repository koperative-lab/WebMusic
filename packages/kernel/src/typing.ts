// Whose key a press is. The keys that play lanes, run a page's actions or
// move a control are heard from the whole page or component, and a person
// who types into a field means the field, as one who moves a slider means the
// slider. An event that leaves a shadow tree names the tree's host as its
// `target`; where it began is the first entry of its composed path.

// What takes no text, by an input's type, else by the role or the name of the element: controls the arrows move, those
// they move among, which a press chooses, those that are only pressed, and links. No other key works them.
const SLIDERS = ['range', 'scrollbar', 'slider', 'spinbutton'];
const CHOICES = ['combobox', 'grid', 'gridcell', 'listbox', 'menu', 'menubar', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option',
  'radio', 'radiogroup', 'tab', 'tablist', 'tree', 'treegrid', 'treeitem'];
const BUTTONS = ['button', 'checkbox', 'color', 'file', 'image', 'reset', 'submit', 'summary', 'switch'];
const LINKS = ['a', 'area', 'link'];
const MOVE = /^(?:Arrow\w+|Home|End|Page\w+)$/, PRESS = /^(?: |Enter)$/;
/** What each group of keys works. */
const WORKED: readonly [RegExp, ReadonlySet<string>][] = [
  [MOVE, new Set([...SLIDERS, ...CHOICES])],
  [PRESS, new Set([...CHOICES, ...BUTTONS])],
  [/^Enter$/, new Set(LINKS)],
];
const TEXTLESS = new Set([...SLIDERS, ...CHOICES, ...BUTTONS]);
/** A key as `aria-keyshortcuts` names it, in either case. */
const named = (key: string): string => key === ' ' ? 'space' : key === '+' ? 'plus' : key.toLowerCase();

/**
 * Whether a key press is for what has the focus: typed into a text field, a
 * select or editable text, in the page or inside a component's shadow tree, or
 * one that works a control there, as an arrow moves a slider and Space presses a
 * button. A control that is drawn says by its `role` what it is, and names in
 * `aria-keyshortcuts` what it takes besides; one that moves a mark among its
 * parts (`aria-activedescendant`) takes the keys that move and those that press.
 * A closed shadow tree shows nothing of itself, so a key pressed inside one — it
 * appears to come from a custom element that does not take the focus itself — is
 * that element's own.
 */
export function isTyping(event: Event): boolean {
  const element = (event.composedPath?.()[0] ?? event.target) as (Partial<HTMLInputElement> & {readonly editContext?: unknown}) | null;
  const name = element?.localName;
  if (!element || !name) return false;
  const kind = (name === 'input' ? element.type : element.getAttribute?.('role') || name) ?? '', key = (event as KeyboardEvent).key ?? '';
  if (WORKED.some(([keys, kinds]) => kinds.has(kind) && keys.test(key))) return true;
  if (element.hasAttribute?.('aria-activedescendant') && (MOVE.test(key) || PRESS.test(key))) return true;
  if (element.getAttribute?.('aria-keyshortcuts')?.toLowerCase().split(/\s+/).includes(named(key))) return true;
  if (name === 'input') return !TEXTLESS.has(kind);
  if (name === 'textarea' || name === 'select' || name === 'option' || element.isContentEditable === true || element.editContext) return true;
  return name.includes('-') && !element.shadowRoot && element.hasAttribute?.('tabindex') === false;
}
