import type { ExemplarSnapshot } from "./exemplar-import-service";

export const smallExemplarSnapshot = {
  snapshotId: "generic-intro-data-science-v1",
  course: {
    title: "Intro Data Science",
    number: "IDS 101",
    description: "Generic invented demo course for importer validation.",
  },
  activityTypes: [
    {
      key: "lecture",
      behaviorFamily: "meeting",
      label: "Class Meeting",
      description: "Synchronous class meeting.",
    },
    {
      key: "practice",
      behaviorFamily: "coursework",
      label: "Practice Work",
      description: "Independent practice activity.",
    },
    { key: "check", behaviorFamily: "assessment", label: "Knowledge Check", description: "An independent check of understanding." },
  ],
  learningModules: [
    {
      stableCode: "LM-DATA",
      title: "Working With Data",
      description: "Students inspect, clean, and summarize small datasets.",
      objectives: ["Describe tabular data", "Summarize variables"],
    },
    {
      stableCode: "LM-MODEL",
      title: "Simple Models",
      description: "Students connect questions to simple predictive models.",
      objectives: ["Explain model inputs", "Evaluate simple model output"],
    },
  ],
  topics: [
    {
      stableCode: "TOPIC-TABLES",
      learningModuleCode: "LM-DATA",
      title: "Tabular Data",
      category: "Data",
      description: "Rows, columns, variables, and observations.",
    },
    {
      stableCode: "TOPIC-SUMMARY",
      learningModuleCode: "LM-DATA",
      title: "Summary Measures",
      category: "Data",
      description: "Counts, centers, and spread for generic datasets.",
    },
    {
      stableCode: "TOPIC-MODEL",
      learningModuleCode: "LM-MODEL",
      title: "Model Fit",
      category: "Modeling",
      description: "Compare simple model predictions with observed values.",
    },
  ],
  activities: [
    {
      stableCode: "ACT-INTRO-DATA",
      typeKey: "lecture",
      learningModuleCode: "LM-DATA",
      title: "Data Tables Studio",
      summary: "Introduce tabular structure using invented examples.",
      topicActions: [
        { topicRef: "TOPIC-TABLES", action: "introduced" },
        { topicRef: "TOPIC-SUMMARY", action: "introduced" },
      ],
    },
    {
      stableCode: "ACT-SUMMARY-PRACTICE",
      typeKey: "practice",
      learningModuleCode: "LM-DATA",
      milestoneTemplates: [
        { role: "release", label: "Practice opens", linkedActivityCode: "ACT-INTRO-DATA", relativeDays: 0, defaultTime: "10:00", timeZone: "UTC" },
        { role: "due", label: "Practice due", linkedActivityCode: "ACT-INTRO-DATA", relativeDays: 7, defaultTime: "17:00", timeZone: "UTC" },
        { role: "review", label: "Review your work", relativeDays: 10, defaultTime: "10:00", timeZone: "UTC" },
      ],
      title: "Summary Practice",
      summary: "Practice computing summaries on invented values.",
      topicActions: [{ topicRef: "TOPIC-SUMMARY", action: "practiced" }],
    },
    {
      stableCode: "ACT-MODEL-CHECK",
      typeKey: "check",
      learningModuleCode: "LM-MODEL",
      milestoneTemplates: [
        { role: "release", label: "Model check opens", linkedActivityCode: "ACT-MODEL-STUDIO", relativeDays: 0, defaultTime: "10:00", timeZone: "UTC" },
        { role: "due", label: "Model check due", linkedActivityCode: "ACT-MODEL-STUDIO", relativeDays: 7, defaultTime: "17:00", timeZone: "UTC" },
      ],
      title: "Model Check",
      summary: "Assess interpretation of simple generic model output.",
      topicActions: [
        { topicRef: "TOPIC-MODEL", action: "introduced" },
        { topicRef: "TOPIC-MODEL", action: "assessed" },
      ],
    },
    {
      stableCode: "ACT-MODEL-STUDIO", typeKey: "lecture", learningModuleCode: "LM-MODEL",
      title: "Model Comparison Studio", summary: "Compare predictions using invented examples.",
      topicActions: [],
    },
    {
      stableCode: "ACT-DEMO-WINDOW-PROJECT", typeKey: "practice", learningModuleCode: "LM-DATA",
      title: "Dataset Summary Project", summary: "Compare patterns in two invented datasets.",
    },
    {
      stableCode: "ACT-DEMO-WINDOW-PHASES", typeKey: "practice", learningModuleCode: "LM-DATA",
      title: "Data Cleaning Exercise", summary: "Inspect a messy table before preparing a clean copy.",
    },
    {
      stableCode: "ACT-DEMO-WINDOW-DUE", typeKey: "check", learningModuleCode: "LM-DATA",
      title: "Table Reading Check", summary: "Interpret values in a small table.",
    },
    {
      stableCode: "ACT-DEMO-WINDOW-OPEN", typeKey: "practice", learningModuleCode: "LM-DATA",
      title: "Variable Types Practice", summary: "Identify variable types in a sample dataset.",
    },
  ],
} satisfies ExemplarSnapshot;

