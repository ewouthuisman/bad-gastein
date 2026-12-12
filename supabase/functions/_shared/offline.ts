// Soipie's answer when every AI model is out of quota: no AI, but never an error.

const WEATHER = /(weer\b|sneeuw|regen|zon\b|zonn|temperat|koud|warm|wind|graden|vries|mist|zicht|forecast)/i;

const OPENERS = [
  'Mijn AI-brein zit even vol (gratis quotum op), dus je krijgt de handmatige versie van Soipie.',
  'Soipie is even zonder hersens: het gratis AI-quotum is op.',
  'Even geen AI: Google vindt dat Soipie vandaag genoeg heeft gepraat.',
];

/** A short, honest reply built without an LLM. Adds the weather when the question is about it. */
export function offlineReply(question: string, weather: string, seed = Date.now()): string {
  const opener = OPENERS[Math.floor(seed / 60_000) % OPENERS.length];
  if (weather && WEATHER.test(question)) return `${opener} Wat ik wel weet over het weer: ${weather.split('\n').slice(0, 2).join(' · ')}`;
  return `${opener} Kijk in de Planning-, Huis- of Berg-tab, of vraag het me over een paar minuten nog eens.`;
}
