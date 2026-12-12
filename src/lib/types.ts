export type Difficulty = 'novice' | 'easy' | 'intermediate' | 'advanced' | 'expert' | 'freeride';

export interface Profile {
  id: string;
  display_name: string;
  color: string;
  role: 'admin' | 'member';
  max_difficulty: 'novice' | 'easy' | 'intermediate' | 'advanced';
}

export const DIFFICULTY_LABELS: Record<Profile['max_difficulty'], string> = {
  novice: 'Alleen oefenweides',
  easy: 'Blauw',
  intermediate: 'Rood',
  advanced: 'Zwart',
};
