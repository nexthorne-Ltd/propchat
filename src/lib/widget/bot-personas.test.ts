import { describe, expect, it } from 'vitest';
import { normalizeBotPersonas, personaFor, personaInitial } from './bot-personas';

describe('bot names and avatars', () => {
  it('keeps names and https images, drops the rest', () => {
    const list = normalizeBotPersonas([
      { id: 'a', name: '  Rowan ', avatar_url: 'https://res.cloudinary.com/x/rowan.png' },
      { id: 'b', name: 'Sara', avatar_url: 'javascript:alert(1)' },
      { id: 'c', name: '', avatar_url: 'https://x/y.png' },
      { id: 'a', name: 'Duplicate id' },
      'junk',
    ]);
    expect(list.map((p) => p.name)).toEqual(['Rowan', 'Sara', 'Duplicate id']);
    expect(list[1].avatar_url).toBeNull();
    expect(new Set(list.map((p) => p.id)).size).toBe(3);
    expect(normalizeBotPersonas(null)).toEqual([]);
  });

  it('a conversation always gets the same bot, and every bot gets chats', () => {
    const list = normalizeBotPersonas([{ name: 'Rowan' }, { name: 'Sara' }, { name: 'Ali' }]);
    const id = '3f6c1b2a-0000-4000-8000-000000000001';
    expect(personaFor(list, id)).toBe(personaFor(list, id));
    const seen = new Set<string>();
    for (let i = 0; i < 60; i++) seen.add(personaFor(list, `conv-${i}`)!.name);
    expect(seen.size).toBe(3);
  });

  it('no bots set: nothing, so the widget keeps its brand look', () => {
    expect(personaFor([], 'x')).toBeNull();
    expect(personaInitial({ name: 'rowan' })).toBe('R');
  });
});
