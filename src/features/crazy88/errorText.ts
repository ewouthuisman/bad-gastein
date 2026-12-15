/** Turns a database error into something to show; the RPC's own messages are in English. */
export function crazy88ErrorText(message: string | undefined): string {
  if (!message) return 'Dat lukte niet.';
  const already = message.match(/already done by (.+)/);
  if (already) return `Deze opdracht staat al op naam van ${already[1]}.`;
  const needs = message.match(/needs at least (\d+) people/);
  if (needs) return `Hier moeten minstens ${needs[1]} mensen aan meedoen.`;
  if (message.includes('solo task')) return 'Dit is een solo-opdracht: alleen jij.';
  if (/mime|size|exceeded/i.test(message)) return 'Die foto kan niet: te groot of geen afbeelding.';
  return 'Dat lukte niet. Heb je bereik?';
}
