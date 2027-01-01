// Put an annotation's replies in the order of a tree: which answer belongs to which question, and which question to which point.
const ASKS = /^(Go deeper|Ask for source|Explain term):/;
const LIMIT = 300;

export const flat = (text) => text.replace(/\s+/g, ' ').trim();
export const sameText = (a, b) => Boolean(a && b) && flat(a).slice(0, LIMIT) === flat(b).slice(0, LIMIT);

/** The quoted point that a message starts or ends with, and the rest of the message. */
export function unquote(text) {
  const lines = text.split('\n');
  const quote = lines.filter((l) => l.startsWith('>')).map((l) => l.replace(/^>\s?/, ''));
  return { about: flat(quote.join(' ')), rest: lines.filter((l) => !l.startsWith('>')).join('\n').trim() };
}

/** `loose` holds the agent's replies to a plain comment. */
export function arrange(note) {
  const asks = [],
    loose = [];
  const messages = [{ by: 'user', text: note.comment }, ...note.replies];
  messages.forEach((message, i) => {
    if (message.by !== 'agent') {
      const { about, rest } = unquote(message.text);
      const wants = ASKS.test(rest);
      if (wants || (i && about && rest.startsWith('I disagree')))
        asks.push({ key: '#' + i, intent: flat(rest), asks: wants, about: i ? about : '', answers: [] });
      return;
    }
    const open = asks.filter((a) => a.asks);
    const first = /^>/.test(message.text.trim()) ? unquote(message.text) : null;
    const named = first && open.filter((a) => sameText(a.about, first.about)).at(-1);
    const ask = named || open.find((a) => !a.answers.length) || open.at(-1);
    (ask ? ask.answers : loose).push(named ? first.rest : message.text);
  });
  return { asks, loose };
}
