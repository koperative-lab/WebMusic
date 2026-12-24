// Whose key a press is. The keys that play lanes, run a page's actions or
// move a control are heard from the whole page or component, and a person
// who types into a field means the field. An event that leaves a shadow
// tree names the tree's host as its `target`; where it began is the first
// entry of its composed path.

/** Inputs that take no text, and the keys that move or press one: a letter does nothing to them. */
const OPERATED = new Set(['button', 'checkbox', 'color', 'file', 'image', 'radio', 'range', 'reset', 'submit']);
const OPERATES = /^(?: |Enter|Arrow\w+|Home|End|Page\w+)$/;

/**
 * Whether a key press is for what has the focus: typed into a text field, a
 * select or editable text, in the page or inside a component's shadow tree, or
 * one that moves a focused slider or check box. A closed shadow tree shows
 * nothing of itself, so a key pressed inside one — it appears to come from a
 * custom element that does not take the focus itself — is that element's own.
 */
export function isTyping(event: Event): boolean {
  const element = (event.composedPath?.()[0] ?? event.target) as (Partial<HTMLInputElement> & {readonly editContext?: unknown}) | null;
  const name = element?.localName;
  if (!element || !name) return false;
  if (name === 'input' && OPERATED.has(element.type ?? '')) return OPERATES.test((event as KeyboardEvent).key ?? '');
  if (name === 'input' || name === 'textarea' || name === 'select' || name === 'option' || element.isContentEditable === true || element.editContext) return true;
  return name.includes('-') && !element.shadowRoot && element.hasAttribute?.('tabindex') === false;
}
