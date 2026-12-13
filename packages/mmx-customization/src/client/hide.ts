/** Hiding of hardcoded codex-ui sidebar entries.
 *
 *  The entries are rendered by `@michengai/dsh-codex-ui` itself — there is no
 *  plugin slot for them and no configuration switch — so the only lever is the
 *  DOM: the element is marked and hidden in place. No React node is removed
 *  and codex-ui is not patched, so a codex-ui upgrade cannot break the plugin
 *  by removing a hook this code depends on. The original keyboard shortcuts
 *  keep working: their listeners are not on the DOM node this rule hides.
 *
 *  Rules are label-driven: each one names the visible labels (en and zh) of the
 *  entries it owns and the attribute that records the ownership. A label that
 *  codex-ui renames stops matching, which shows the entry again instead of
 *  hiding the wrong thing.
 *
 *  The hiding is idempotent: an element that already carries a rule's marker
 *  is left alone, so a re-render costs nothing and a second pass never
 *  rewrites a `display` the sidebar owns.
 */

/** One hiding rule: the labels it matches and the marker it stamps. */
export interface HideRule {
  /** Attribute set on every element this rule hides. */
  readonly marker: string
  /** Visible labels, exactly as codex-ui renders them (en and zh). */
  readonly labels: readonly string[]
}

/** The hardcoded IM Assistant entry, t("sidebar.assistant"). */
export const IM_ASSISTANT_RULE: HideRule = {
  marker: 'data-hide-im-assistant',
  labels: ['IM Assistant', 'IM助理'],
}

/** The top "New chat" row, t("sidebar.newSession"): the host's own new-session
 *  button. Hiding the row leaves the shortcut (Ctrl+Alt+N / the keybinding the
 *  host registers) and the "New session" control in the header untouched. */
export const NEW_CHAT_RULE: HideRule = {
  marker: 'data-hide-new-chat',
  labels: ['New chat', '新会话'],
}

/** The footer rows that lead into the plugin market and the plugin wizard,
 *  t("sidebar.browsePlugins") and t("sidebar.createPlugin"). */
export const BROWSE_PLUGINS_RULE: HideRule = {
  marker: 'data-hide-browse-plugins',
  labels: ['Browse other plugins', '浏览更多插件'],
}

export const CREATE_PLUGIN_RULE: HideRule = {
  marker: 'data-hide-create-plugin',
  labels: ['Create your plugin', '创建你的插件'],
}

/** Every rule one scheduled pass applies. */
export const HIDE_RULES: readonly HideRule[] = [
  IM_ASSISTANT_RULE,
  NEW_CHAT_RULE,
  BROWSE_PLUGINS_RULE,
  CREATE_PLUGIN_RULE,
]

/** Labels of the IM Assistant entry, kept as a named export for callers that
 *  only care about that rule. */
export const LABELS: readonly string[] = IM_ASSISTANT_RULE.labels

/** Marker of the IM-assistant rule. The sidebar layout reads it to tell a
 *  `display` write this rule owns from its own. */
export const MARKER = IM_ASSISTANT_RULE.marker

const CANDIDATES = 'button, [role="menuitem"], [role="option"]'

/** A trailing shortcut hint codex-ui renders inside the row, e.g. the
 *  "CtrlAltN" in "New chatCtrlAltN". Matched on its own so the `kbd` text
 *  cannot make a label miss. */
const SHORTCUT_SUFFIX = /^(?:(?:Ctrl|Cmd|⌘|Alt|⌥|Shift|⇧|\+))+[A-Z0-9]$/

function textMatches(text: string, labels: readonly string[]): boolean {
  if (labels.includes(text)) return true
  for (const label of labels) {
    if (!text.startsWith(label)) continue
    const rest = text.slice(label.length).trim()
    if (rest !== '' && SHORTCUT_SUFFIX.test(rest)) return true
  }
  return false
}

function isTarget(el: Element, labels: readonly string[]): boolean {
  const aria = el.getAttribute('aria-label')?.trim()
  if (aria !== undefined && aria !== '' && labels.includes(aria)) return true
  // Command-palette rows wrap the label in .dcu-search-main next to a detail span.
  const main = el.querySelector('.dcu-search-main')
  const text = (main ?? el).textContent?.trim() ?? ''
  return textMatches(text, labels)
}

/** Hide every entry under root that matches one of `rules`; idempotent.
 *  Returns how many elements were newly hidden. */
export function hideEntries(root: ParentNode, rules: readonly HideRule[] = HIDE_RULES): number {
  let hidden = 0
  for (const el of root.querySelectorAll<HTMLElement>(CANDIDATES)) {
    for (const rule of rules) {
      if (el.hasAttribute(rule.marker)) continue
      if (!isTarget(el, rule.labels)) continue
      el.setAttribute(rule.marker, '')
      el.style.display = 'none'
      hidden++
      break
    }
  }
  return hidden
}

/** Hide the hardcoded IM Assistant entry; kept for callers that only want that
 *  rule. The scheduled pass uses {@link hideEntries} with {@link HIDE_RULES}. */
export function hideImAssistant(root: ParentNode): number {
  return hideEntries(root, [IM_ASSISTANT_RULE])
}
