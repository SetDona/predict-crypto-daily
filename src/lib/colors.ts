// Teal / orange instead of green / red: distinguishable for red-green colour blindness.
export const UP = '#2DD4BF';
export const DOWN = '#FB923C';

export function alpha(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

// Green / red, used where the user asked for them explicitly (High / Low price tiles).
export const GREEN = '#3FB950';
export const RED = '#F85149';
