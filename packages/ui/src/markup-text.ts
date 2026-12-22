// For the self-tests: what the markup of a component says, without its tags. It reads what React and
// `toHtml` write: both escape "<" and ">" in texts and attributes, so each "<" opens a tag and the
// next ">" ends it. It is no reader for markup from elsewhere, and its result is not safe markup.

/** The text between the tags, as written (`&amp;` stays). Throws on a tag without an end. */
export function textInMarkup(markup: string): string {
  let text = '';
  let from = 0;
  for (let open = markup.indexOf('<'); open !== -1; open = markup.indexOf('<', from)) {
    const end = markup.indexOf('>', open);
    if (end === -1) throw new Error(`a tag without an end: ${markup.slice(open, open + 40)}`);
    text += markup.slice(from, open);
    from = end + 1;
  }
  return text + markup.slice(from);
}
