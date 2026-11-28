import { describe, expect, it } from 'vitest';
import { contactName, contactSearchFilter, contactsToCsv, type ContactRow } from './contacts';

const row = (over: Partial<ContactRow> = {}): ContactRow => ({
  id: 'v1',
  name: 'Ali Khan',
  email: 'ali@gmail.com',
  location: 'Lahore, Pakistan',
  firstSeen: '2026-11-01T10:00:00Z',
  lastSeen: '2026-11-28T10:00:00Z',
  visits: 3,
  conversations: 2,
  lastConversationId: 'c1',
  ...over,
});

describe('contact search', () => {
  it('searches name and email', () => {
    expect(contactSearchFilter('ali')).toBe('name.ilike.%ali%,email.ilike.%ali%');
  });

  it('cannot break out of the PostgREST filter', () => {
    const f = contactSearchFilter('a),id.eq.1,(name.ilike.%');
    expect(f).not.toMatch(/[()]/);
    expect(f?.split(',')).toHaveLength(2);
  });

  it('is no filter for an empty or symbol-only query', () => {
    expect(contactSearchFilter('   ')).toBeNull();
    expect(contactSearchFilter('%,()')).toBeNull();
  });
});

describe('contact name', () => {
  it('falls back to the part of the email before @', () => {
    expect(contactName(row({ name: null }))).toBe('ali');
    expect(contactName(row({ name: '  ' }))).toBe('ali');
  });
});

describe('contacts CSV', () => {
  it('has a header and one line per contact', () => {
    const csv = contactsToCsv([row(), row({ id: 'v2', email: 'sara@example.com', name: 'Sara' })]);
    const lines = csv.replace('﻿', '').split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe('"Name","Email","Location","First seen","Last seen","Visits","Conversations"');
    expect(lines[1]).toContain('"ali@gmail.com"');
  });

  it('quotes commas and quotes, and defuses spreadsheet formulas', () => {
    const csv = contactsToCsv([row({ name: '=HYPERLINK("http://x")', location: 'Karachi, "PK"' })]);
    expect(csv).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(csv).toContain('"Karachi, ""PK"""');
  });
});
