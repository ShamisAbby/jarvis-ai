/**
 * Live audio level (0..1) for the visualisers. Kept OUTSIDE the React store on
 * purpose: it changes 60 times a second, and putting it in the store made every
 * panel re-render at that rate, which is what made the animations stutter.
 */
export const meter = { level: 0 }
