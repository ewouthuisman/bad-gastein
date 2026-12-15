// Soipie's answer when no AI model answers in time (overloaded or out of quota): no AI, but never an error.

const WEATHER = /(weer\b|sneeuw|regen|zon\b|zonn|temperat|koud|warm|wind|graden|vries|mist|zicht|forecast)/i;

const OPENERS = [
  'De gratis AI van Google is even overbelast, dus je krijgt de handmatige versie van Soipie.',
  'Soipie is even zonder hersens: de gratis AI van Google reageert nu niet.',
  'Even geen AI: Google laat gratis gebruikers nu in de rij staan.',
];

/** A short, honest reply built without an LLM. Adds the weather when the question is about it. */
export function offlineReply(question: string, weather: string, seed = Date.now()): string {
  const opener = OPENERS[Math.floor(seed / 60_000) % OPENERS.length];
  if (weather && WEATHER.test(question))
    return `${opener} Wat ik wel weet over het weer: ${weather.split('\n').slice(0, 2).join(' · ')}`;
  return `${opener} Kijk in de Planning- of Berg-tab (het huis staat onder Soipie), of vraag het me zo nog eens (je berichtenteller gaat er niet van omlaag).`;
}
