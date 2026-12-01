export const HOME_CASE_STUDY = {
  id: "case-study",
  title: "Bina Capital’s AI Value Chain Map",
  projectUrl: "https://www.bina.capital/ai",
  summary:
    "I designed the research methodology behind an automated map of public companies in the AI supply chain. The map measures AI revenue exposure separately from how hard a company’s role is to replace, so a company can appear in the research without receiving a rank.",
  decision:
    "The ranking gives 60% weight to value-chain criticality and 40% to AI revenue exposure. Criticality requires dated primary sources on constrained supply, substitutability, and downstream dependence. A company without a complete assessment keeps its exposure score and stays unranked.",
  result:
    "The November 30, 2026 snapshot covered 95 companies across 14 categories. Its public CSV recorded 33 ranks under methodology version 3.0.0.",
  sources: [
    { name: "Explore the AI company leaderboard", url: "https://www.bina.capital/ai/leaderboard" },
    { name: "Read the methodology and changelog", url: "https://www.bina.capital/ai/methodology" },
    { name: "Download the published data (CSV)", url: "https://www.bina.capital/data/ai-map.csv" },
  ],
} as const;
