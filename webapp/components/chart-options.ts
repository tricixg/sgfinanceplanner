/** Shared chart options. No Chart.js import here, so pages can use it without loading Chart.js. */
export const chartOptionsBase = {
  responsive: true,
  maintainAspectRatio: false as const,
  plugins: { legend: { display: false } },
};
