// A redirect keeps an old bookmark working, so nothing on the site links to it
// and the link check never follows it. When its target page is renamed or loses
// a heading, the browser opens the wrong place without an error; this check
// reads every target instead.

/**
 * The problems of the site's redirects. `redirects` maps an old address to its
 * target, and `pages` an address to the `headings` (anchors) of the page there;
 * addresses end in a slash, and a target may carry a fragment.
 */
export function redirectProblems({redirects, pages}) {
  const problems = [];
  for (const [from, target] of redirects) {
    const [path, fragment] = target.split('#');
    const url = path.endsWith('/') ? path : `${path}/`;
    if (pages.has(from)) problems.push(`${from} redirects to ${target}, but it is a page`);
    if (redirects.has(url)) problems.push(`${from} → ${target} leads to another redirect, to ${redirects.get(url)}`);
    else if (!pages.has(url)) problems.push(`${from} → ${target} is not a page`);
    else if (fragment !== undefined && !pages.get(url).headings.has(fragment)) {
      problems.push(`${from} → ${target}: no heading #${fragment} on that page`);
    }
  }
  return problems;
}
