/** Remove the localized "example" lead-in used in composer placeholder copy. */
export function stripLocalizedExamplePrefix(value: string) {
  return value.replace(/^(?:Example|例如|例|예)\s*[:：]\s*/i, "");
}

/** Keep compact suggestion chips readable across Latin and CJK punctuation. */
export function compactExampleLabel(value: string) {
  return value.split(/[,.。？，、!?！]/, 1)[0]?.trim() || value;
}
