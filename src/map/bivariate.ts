// Two things in one colour: the air right now (reds, left to right) and a long-run burden
// (blues, bottom to top). The darkest cells are where both are high. Joshua Stevens'
// red-blue bivariate scheme, chosen because it stays readable when printed in grey.

export type Biv = {key: string; air: 1 | 2 | 3; cause: 1 | 2 | 3; color: string};

const grid: Record<string, string> = {
  a1c1: '#e8e8e8', a2c1: '#e4acac', a3c1: '#c85a5a',
  a1c2: '#b0d5df', a2c2: '#ad9ea5', a3c2: '#985356',
  a1c3: '#64acbe', a2c3: '#627f8c', a3c3: '#574249',
};

export const BIVARIATE: Biv[] = ([1, 2, 3] as const).flatMap((cause) =>
  ([1, 2, 3] as const).map((air) => ({key: `a${air}c${cause}`, air, cause, color: grid[`a${air}c${cause}`]})),
);

export const AIR_BANDS = ['Good, 0 to 50', 'Moderate, 51 to 100', 'Over 100'];
export const CAUSE_BANDS = ['Lower third of California', 'Middle third', 'Top third'];

export function classify(air: number | null, causePct: number | null): string | null {
  if (air == null || causePct == null || !Number.isFinite(causePct)) return null;
  const a = air <= 50 ? 1 : air <= 100 ? 2 : 3;
  const c = causePct < 100 / 3 ? 1 : causePct < 200 / 3 ? 2 : 3;
  return `a${a}c${c}`;
}
