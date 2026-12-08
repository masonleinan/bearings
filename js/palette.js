// Category colors: the darker version of the Bright palette chosen on Dec 6, 2026.
// Each background has dark text of its own hue.

export const COLORS = [
  { id: 'blue', name: 'Blue', bg: '#3B86DB', fg: '#061C3A' },
  { id: 'purple', name: 'Purple', bg: '#9966D6', fg: '#24083F' },
  { id: 'teal', name: 'Teal', bg: '#27A99B', fg: '#022824' },
  { id: 'red', name: 'Red', bg: '#E2544A', fg: '#3D0806' },
  { id: 'green', name: 'Green', bg: '#56AD45', fg: '#102E08' },
  { id: 'orange', name: 'Orange', bg: '#E68A14', fg: '#3A1F00' },
  { id: 'pink', name: 'Pink', bg: '#DE559A', fg: '#3D0624' },
  { id: 'yellow', name: 'Yellow', bg: '#E6BC1F', fg: '#332700' },
];

export const NEUTRAL = { id: 'none', name: 'None', bg: 'var(--row-neutral)', fg: 'var(--ink)' };

export const colorOf = (category) => (category && COLORS.find((c) => c.id === category.color)) || NEUTRAL;

// A small dot's color: the category's, or gray when there's no category.
export const dotOf = (category) => (category ? colorOf(category).bg : 'var(--ink-3)');
