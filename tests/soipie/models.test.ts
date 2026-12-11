import { describe, expect, it } from 'vitest';
import { chooseFlashModel, geminiBody, orderModels, rankFlashModels } from '../../supabase/functions/_shared/models.ts';
import { offlineReply } from '../../supabase/functions/_shared/offline.ts';

describe('chooseFlashModel', () => {
  it('picks the newest stable Flash model', () => {
    expect(chooseFlashModel(['gemini-2.0-flash', 'gemini-3.0-flash', 'gemini-3.0-pro', 'gemini-2.5-flash-lite'])).toBe('gemini-3.0-flash');
  });
  it('skips lite, image, audio and preview variants', () => {
    expect(chooseFlashModel(['gemini-3.1-flash-lite', 'gemini-3.1-flash-image', 'gemini-3.1-flash-preview-09', 'gemini-3.0-flash-001'])).toBe('gemini-3.0-flash-001');
  });
  it('falls back to the flash alias when nothing matches', () => {
    expect(chooseFlashModel(['gemini-3.0-pro'])).toBe('gemini-flash-latest');
  });
});

describe('rankFlashModels', () => {
  it('ranks newest stable first, lite after, and always ends with the aliases', () => {
    const r = rankFlashModels(['gemini-2.5-flash-lite', 'gemini-3.0-flash', 'gemini-2.5-flash', 'gemini-3.0-pro', 'gemini-3.0-flash-image']);
    expect(r).toEqual(['gemini-3.0-flash', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-flash-latest', 'gemini-flash-lite-latest']);
  });
  it('adds instruction-tuned Gemma models last, newest and biggest first', () => {
    const r = rankFlashModels(['gemma-3-4b-it', 'gemini-3.5-flash', 'gemma-3-27b-it', 'gemma-3n-e4b-it', 'gemma-4-31b-it', 'gemma-3-27b']);
    expect(r).toEqual(['gemini-3.5-flash', 'gemini-flash-latest', 'gemini-flash-lite-latest', 'gemma-4-31b-it', 'gemma-3-27b-it', 'gemma-3-4b-it']);
  });
  it('keeps every model, not just the first four', () => {
    const names = ['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemma-3-27b-it'];
    expect(rankFlashModels(names)).toEqual(expect.arrayContaining(names));
  });
});

describe('orderModels', () => {
  const models = ['a', 'b', 'c'];
  it('keeps the order for the chat and reverses it for background jobs', () => {
    expect(orderModels(models, 'best', new Map())).toEqual(['a', 'b', 'c']);
    expect(orderModels(models, 'cheap', new Map())).toEqual(['c', 'b', 'a']);
  });
  it('moves models that recently hit their quota to the end', () => {
    expect(orderModels(models, 'best', new Map([['a', 2000]]), 1000)).toEqual(['b', 'c', 'a']);
    expect(orderModels(models, 'best', new Map([['a', 500]]), 1000)).toEqual(['a', 'b', 'c']);
  });
});

describe('geminiBody', () => {
  const msgs = [
    { role: 'system' as const, content: 'Je bent Soipie.' },
    { role: 'user' as const, content: 'Hoi' },
    { role: 'assistant' as const, content: 'Hallo' },
    { role: 'user' as const, content: 'Weer?' },
  ];
  it('uses a system instruction and no thinking for Gemini', () => {
    const b = geminiBody('gemini-3.5-flash', msgs, 600, true);
    expect(b.systemInstruction).toEqual({ parts: [{ text: 'Je bent Soipie.' }] });
    expect(b.generationConfig).toMatchObject({ thinkingConfig: { thinkingBudget: 0 } });
    expect(b.contents[0]).toEqual({ role: 'user', parts: [{ text: 'Hoi' }] });
  });
  it('folds the system text into the first user turn for Gemma', () => {
    const b = geminiBody('gemma-3-27b-it', msgs, 600, true);
    expect(b.systemInstruction).toBeUndefined();
    expect(b.generationConfig).not.toHaveProperty('thinkingConfig');
    expect(b.contents[0]).toEqual({ role: 'user', parts: [{ text: 'Je bent Soipie.\n\nHoi' }] });
    expect(b.contents).toHaveLength(3);
  });
});

describe('offlineReply', () => {
  it('always answers, and adds the weather when asked about it', () => {
    expect(offlineReply('Waar lunchen we?', 'Dal: -2°C')).toMatch(/quotum|AI/);
    expect(offlineReply('Gaat het sneeuwen?', 'Dal: -2°C, sneeuw\nTop: -9°C\nMorgen')).toContain('Dal: -2°C, sneeuw · Top: -9°C');
  });
});
