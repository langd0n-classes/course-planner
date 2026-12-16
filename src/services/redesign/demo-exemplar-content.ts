import type { ExemplarSnapshot } from "./exemplar-import-service";

export const demoTimeZone = "America/New_York";

export const demoMeetingPatterns = [
  { key: "lecture", label: "Lecture", days: ["tuesday", "thursday"], start: "10:00", end: "11:15" },
  { key: "lab", label: "Discussion/Lab", days: ["friday"], start: "13:00", end: "13:50" },
];

type Activity = ExemplarSnapshot["activities"][number];
type Topic = ExemplarSnapshot["topics"][number];
type TopicAction = NonNullable<Activity["topicActions"]>[number];
type Milestone = NonNullable<Activity["milestoneTemplates"]>[number];
type Minutes = readonly [min: number, max: number];

const curriculum = [
  {
    title: "Reproducible Workflows",
    description: "Start a notebook, trace its dependencies, and document where evidence comes from.",
    category: "Workflow",
    topics: [
      ["Analysis Workflow", "An analysis workflow connects a question to evidence, a check, and a claim."],
      ["Notebook Cells", "Notebook cells keep runnable code beside text that explains its purpose."],
      ["Execution State", "Execution state records the values created by cells in the order they ran."],
      ["Notebook Shortcuts", "Keyboard shortcuts speed up cell navigation and editing."],
      ["File Paths", "Relative paths locate inputs from a known working directory."],
      ["Error Messages", "Tracebacks point to the statement and error type that interrupted execution."],
      ["Source Notes", "Source notes record where a dataset came from and what its rows represent."],
      ["Help Channels", "Help channels match setup questions, conceptual questions, and feedback to different forms of support."],
    ],
    lectures: [
      ["A Question and a Notebook", "Trace a question about park visits from source data to a reproducible notebook."],
      ["From Errors to Evidence", "Repair a missing input path and document the repaired analysis."],
    ],
    check: ["Notebook Reproducibility Check", "Diagnose a notebook that works only when cells run out of order."],
  },
  {
    title: "Programming Foundations",
    description: "Use small Python programs to represent, transform, and check values.",
    category: "Programming",
    topics: [
      ["Variables", "Variables name values so later expressions can use them."],
      ["Scalar Types", "Integers, floats, strings, and Booleans represent different kinds of values."],
      ["Type Conversion", "Explicit conversion reconciles values stored in different types."],
      ["List Indexing", "A list index locates one element by its position."],
      ["List Slices", "A slice selects a contiguous part of a list using start and stop positions."],
      ["Functions", "A function maps named inputs to a result that can be reused."],
      ["Conditional Logic", "Conditional branches use truth values to select which statements run."],
      ["Loop Control", "A loop can skip an iteration or end early in response to a condition."],
    ],
    lectures: [
      ["Names, Values, and Types", "Represent station readings as numbers and labels."],
      ["Lists and Slices", "Select a time segment from a sequence of readings."],
      ["Functions and Branches", "Put a unit conversion and an input check inside a reusable function."],
      ["Program Tracing", "Trace a short program by hand before checking its output."],
    ],
    check: ["Python Tracing Check", "Predict values after conversion, indexing, slicing, and one conditional branch."],
  },
  {
    title: "Tables and Data Claims",
    description: "Inspect tabular evidence, repair common issues, and state claims within its limits.",
    category: "Data Quality",
    topics: [
      ["Observations and Variables", "Each observation describes a unit and each variable records one characteristic."],
      ["DataFrame Construction", "A pandas DataFrame holds named columns built from records or imported files."],
      ["Table Inspection", "Shape, column types, and a preview help detect surprises before analysis."],
      ["Row and Column Selection", "Labels and positions give different ways to extract parts of a table."],
      ["Missing Values", "Missing-value counts show which measurements are unavailable and where."],
      ["Data Cleaning", "Cleaning rules make inconsistent or invalid inputs usable while preserving an audit trail."],
      ["Duplicate Records", "Duplicate detection depends on which fields define a unique observation."],
      ["Evidence Limits", "A table can support only claims that its measured variables and collection process justify."],
    ],
    lectures: [
      ["Rows as Evidence", "Build a table from records and identify its unit of observation."],
      ["Inspection and Selection", "Inspect the columns and select records for a focused comparison."],
      ["Missingness and Duplicates", "Choose cleaning rules for an incomplete trip log."],
      ["Claims From Messy Records", "Compare evidence before and after cleaning and qualify the conclusion."],
    ],
    check: ["Table Quality Check", "Diagnose selection and cleaning mistakes in a simple analysis."],
  },
  {
    title: "Patterns and Visualization",
    description: "Summarize groups and use charts to explain patterns in a table.",
    category: "Exploration",
    topics: [
      ["Boolean Filters", "A Boolean mask selects rows that satisfy a stated condition."],
      ["Sort Order", "Sorting makes rankings and changes in a variable easier to inspect."],
      ["Group Aggregation", "Aggregation reduces each group to summaries computed from its observations."],
      ["Summary Statistics", "Counts and averages summarize different aspects of a dataset."],
      ["Chart Encodings", "Position, length, and color encode values and categories in a chart."],
      ["Chart Interpretation", "A chart interpretation identifies a pattern and cites the comparison that supports it."],
      ["Table Joins", "A join connects records through a shared key whose uniqueness affects the result."],
      ["Interactive Charts", "Interactive charts expose additional values through controls such as filters and tooltips."],
    ],
    lectures: [
      ["Filtering and Ranking", "Filter trips by purpose and rank stations by observed counts."],
      ["Grouped Summaries", "Compare how totals and rates change the ranking of two groups."],
      ["Charts and Comparison", "Select encodings that make a comparison readable."],
      ["Joining Evidence", "Join station metadata to counts and inspect the result for duplicate matches."],
    ],
    check: ["Chart and Aggregation Check", "Identify a misleading chart and recalculate its grouped summary."],
  },
  {
    title: "Variation and Distributions",
    description: "Describe distributions and compare their typical values, spread, and unusual observations.",
    category: "Variation",
    topics: [
      ["Histogram Bins", "Bin boundaries determine which observations count toward each bar of a histogram."],
      ["Distribution Shape", "A distribution can show asymmetry, clusters, or multiple peaks."],
      ["Measures of Center", "The mean and median answer different questions about a typical value."],
      ["Measures of Spread", "Spread measures describe how far observations vary from one another."],
      ["Quartiles", "Quartiles divide ordered observations into four portions."],
      ["Outlier Effects", "Extreme observations can shift some summaries more than others."],
      ["Distribution Comparisons", "Common axes and consistent scales make distributions comparable across groups."],
      ["Tail Behavior", "The tails describe how observations thin out far from the center."],
    ],
    lectures: [
      ["Reading Histograms", "Compare several choices of bins for the same trip durations."],
      ["Center, Spread, and Outliers", "Measure what happens to summaries when a very long trip is added."],
      ["Comparing Distributions", "Compare weekday and weekend trips using common scales."],
    ],
    check: ["Distribution Check", "Choose a measure of spread and support a comparison from two histograms."],
  },
  {
    title: "Probability and Uncertainty",
    description: "Use simulations and repeated samples to quantify uncertainty in an estimate.",
    category: "Uncertainty",
    topics: [
      ["Probability Rules", "Addition and multiplication rules combine chances for specified events."],
      ["Independent Events", "Independent events leave each other's probabilities unchanged."],
      ["Random Simulation", "A simulation repeats a random process under a clearly specified model."],
      ["Simulation Stability", "Simulation estimates typically fluctuate less as more trials are run."],
      ["Sampling Bias", "A sample can misrepresent a population when inclusion depends on the quantity of interest."],
      ["Sampling Distributions", "A sampling distribution describes how a statistic varies across repeated samples."],
      ["Bootstrap Resampling", "Bootstrap samples draw with replacement to approximate repeated sampling from observed data."],
      ["Confidence Intervals", "A confidence procedure constructs intervals with a stated long-run coverage rate."],
    ],
    lectures: [
      ["Probability Models", "Use a simple reliability scenario to compare joint and individual chances."],
      ["Simulation and Chance", "Estimate a probability repeatedly and inspect how estimates stabilize."],
      ["Samples and Statistics", "Compare variability in sample means from two sample sizes."],
      ["Bootstrap Intervals", "Resample observations to quantify uncertainty around an estimate."],
    ],
    check: ["Uncertainty Check", "Interpret an interval and identify a sampling bias that it cannot address."],
  },
  {
    title: "Testing and Study Design",
    description: "Use a chance model to evaluate evidence and study design to qualify causal claims.",
    category: "Inference",
    topics: [
      ["Null and Alternative", "A hypothesis test compares a baseline explanation with a specified alternative."],
      ["Test Statistics", "A test statistic summarizes how strongly observed data differ from a reference."],
      ["Randomization Tests", "Reassigned labels generate a reference distribution when assignments are exchangeable."],
      ["P-values", "A p-value is the chance of a result at least as extreme under the null model."],
      ["Decision Errors", "False positives and false negatives arise from different combinations of truth and decision."],
      ["Randomized Experiments", "Random assignment helps balance potential causes between treatment groups."],
      ["Confounding", "A confounder can influence both the explanatory variable and the outcome."],
      ["Causal Claims", "A causal claim requires a design and assumptions that support the comparison."],
    ],
    lectures: [
      ["Hypotheses and Evidence", "Specify a null model and decide which statistic would challenge it."],
      ["Randomization and Decisions", "Build a reference distribution and interpret a decision error."],
      ["Experiments and Causality", "Critique a comparison where participation is voluntary."],
    ],
    check: ["Study Design Check", "Interpret a test and identify when confounding limits the conclusion."],
  },
  {
    title: "Models and Communication",
    description: "Evaluate simple predictions and explain what the evidence can support.",
    category: "Modeling",
    topics: [
      ["Linear Regression", "A fitted line estimates how a response changes with a numeric predictor."],
      ["Residuals", "A residual measures the difference between an observed response and its prediction."],
      ["Model Assumptions", "Model assumptions describe conditions that make an estimate or prediction credible."],
      ["Holdout Evaluation", "Held-out observations measure prediction error on cases excluded from fitting."],
      ["Classification Errors", "A confusion matrix separates kinds of correct and incorrect classifications."],
      ["Classification Thresholds", "A threshold changes the trade-off between missed cases and false alarms."],
      ["Modeling Bias", "Uneven error rates across groups can reveal practical harms of a model."],
      ["Evidence Communication", "A concise explanation connects a result to a decision and states its limits."],
    ],
    lectures: [
      ["Regression and Residuals", "Fit a line to travel times and use residuals to check its fit."],
      ["Prediction and Error", "Compare held-out errors and inspect who experiences the largest misses."],
      ["Explaining a Model", "Present a finding to a reader who needs to act on it."],
    ],
    check: ["Model Interpretation Check", "Explain a residual pattern, a holdout result, and a limitation for a reader."],
  },
];

const uncovered = new Set(["Notebook Shortcuts", "Interactive Charts"]);
const practiceOnly = new Set(["Help Channels", "Loop Control", "Tail Behavior", "Classification Thresholds"]);
const code = (number: number) => String(number).padStart(2, "0");
const lectureCode = (number: number) => `ACT-LEC-${code(number)}`;
const labCode = (number: number) => `ACT-LAB-${code(number)}`;
const actions = (topics: Topic[], action: TopicAction["action"]): TopicAction[] =>
  topics.map(topic => ({ topicRef: topic.stableCode, action }));

const modules = curriculum.map(({ title, description }, index) => ({
  stableCode: `LM-${code(index + 1)}`, title, description,
}));
const moduleTopics = curriculum.map(({ category, topics }, moduleIndex) => topics.map(([title, description], topicIndex) => ({
  stableCode: `TOPIC-${code(moduleIndex + 1)}-${code(topicIndex + 1)}`,
  learningModuleCode: modules[moduleIndex].stableCode,
  title, category, description,
})));
const coveredTopics = moduleTopics.map(topics => topics.filter(topic => !uncovered.has(topic.title)));

export const demoEffort = new Map<string, Minutes>();
export const demoProjectEffortParts = [
  { label: "Reading", minMinutes: 30, maxMinutes: 50, note: "Inspect source notes and choose an appropriate comparison." },
  { label: "Practice", minMinutes: 150, maxMinutes: 250, note: "Clean, compare, visualize, and revise the group's evidence." },
];

function milestone(role: Milestone["role"], label: string, linkedActivityCode: string, defaultTime: string, relativeDays = 0): Milestone {
  return { role, label, linkedActivityCode, relativeDays, defaultTime, timeZone: demoTimeZone };
}

const lectures: Activity[] = [];
const work: Activity[] = [];

function addWork(activity: Activity, effort?: Minutes) {
  work.push(activity);
  if (effort) demoEffort.set(activity.stableCode, effort);
}

for (const [index, unit] of curriculum.entries()) {
  const learningModuleCode = modules[index].stableCode;
  const topics = coveredTopics[index];
  // Introduce the new Topics before the module's closing synthesis lecture.
  const batches = unit.lectures.length - 1;
  for (const [position, [title, summary]] of unit.lectures.entries()) {
    const boundary = (n: number) => Math.ceil(n * topics.length / batches);
    const closing = position === batches;
    lectures.push({
      stableCode: lectureCode(lectures.length + 1), typeKey: "lecture", learningModuleCode, title, summary,
      topicActions: actions(closing ? topics : topics.slice(boundary(position), boundary(position + 1)),
        closing ? "practiced" : "introduced"),
    });
  }
  const last = lectures.at(-1)!.stableCode;
  const [checkTitle, checkSummary] = unit.check;
  addWork({
    stableCode: `ACT-CHECK-${code(index + 1)}`, typeKey: "check", learningModuleCode, title: checkTitle, summary: checkSummary,
    topicActions: actions(topics.filter(topic => !practiceOnly.has(topic.title)), "assessed"),
    milestoneTemplates: [
      ...(index === 0 ? [] : [milestone("release", "Check opens", last, "16:15")]),
      milestone("due", "Check due", last, "17:00"),
    ],
  }, [15 + index, 25 + index]);
}

const labSessions = [
  [0, [0, 1, 2], "Notebook Setup Clinic", "Re-run a notebook after clearing its state and record the outcome.",
    "Cell Order Sketch", "Predict the first error when a notebook runs from a clean start."],
  [0, [2, 3, 5], "Reproducibility Exchange", "Run a peer's notebook using only its written instructions.",
    "Notebook Restart Exercise", "List the files and starting conditions needed to repeat a notebook run."],
  [1, [0, 1, 2], "Type Conversion Bench", "Repair conversions in a short sensor script.",
    "Reading Converter Exercise", "Mark which station readings need conversion before arithmetic."],
  [1, [3, 4, 5, 6], "Program Tracing Pairs", "Compare hand traces of branching code with actual output.",
    "List Slice Sketch", "Predict which values a function selects from a list of readings."],
  [2, [0, 2, 3], "Column and Row Inspection", "Find evidence of a malformed field in a table preview.",
    "Table Preview", "Identify the observational unit and flag a column that needs inspection."],
  [2, [4, 5, 6], "Cleaning Decisions", "Compare the effect of keeping and removing incomplete rows.",
    "Trip Log Cleaning Exercise", "Flag two ambiguous records and explain what to check before removing them."],
  [3, [0, 2, 3], "Grouped Table Workshop", "Compare two ways to summarize parking records.",
    "Filter Prediction", "Predict which rides remain after applying two conditions."],
  [3, [4, 5, 6], "Chart Critique", "Annotate a chart so a reader can verify the comparison.",
    "Station Pattern Exercise", "Sketch how to chart a comparison with a clear denominator."],
  [4, [0, 1, 2], "Distribution Gallery", "Compare histogram shapes from different choices of bins.",
    "Histogram Sketch", "Predict how a wider bin changes the appearance of a travel time histogram."],
  [4, [3, 5, 6, 7], "Outlier Sensitivity", "Compare travel time summaries with and without a long trip.",
    "Travel Time Comparison Exercise", "Choose spread measures for two distributions that have different tails."],
  [5, [2, 3, 6, 7], "Simulation and Resampling Workshop", "Compare repeated simulation runs and bootstrap estimates.",
    "Resampling Exercise", "Identify which observations can recur when drawing a bootstrap sample."],
  [6, [0, 1], "Experiment Design Studio", "Propose a randomized experiment and describe what it could establish.",
    "Experiment Critique Exercise", "State a null hypothesis and choose a statistic for a comparison."],
  [7, [0, 1, 2], "Model Evaluation Studio", "Compare two fitted lines and use residuals to explain a limitation.",
    "Residual Plot Sketch", "Sketch residuals for a model that overpredicts short trips."],
] as const;

const labs: Activity[] = [];
for (const [position, [index, topicIndices, labTitle, labSummary, prepTitle, prepSummary]] of labSessions.entries()) {
  const anchor = labCode(position + 1);
  const learningModuleCode = modules[index].stableCode;
  const topicActions = actions(topicIndices.map(topicIndex => coveredTopics[index][topicIndex]), "practiced");
  labs.push({
    stableCode: anchor, typeKey: "lab", learningModuleCode, title: labTitle, summary: labSummary, topicActions,
  });
  addWork({
    stableCode: `ACT-PREP-${code(position + 1)}`, typeKey: "practice", learningModuleCode,
    title: prepTitle, summary: prepSummary, topicActions,
    milestoneTemplates: [milestone("release", "Preparation opens", anchor, "12:00", -3),
      milestone("due", "Preparation due", anchor, "09:00")],
  }, [20 + position * 2, 35 + position * 3]);
}

for (const [lab, index, title, summary, effort] of [
  [3, 1, "Conversion Lab Notes", "Submit a corrected script with examples that reproduce the original error.", [50, 80]],
  [6, 2, "Cleaning Audit Write-up", "Document how two cleaning choices changed a trip count.", [70, 110]],
  [10, 4, "Distribution Problem Set", "Compare travel times from two routes and justify a summary of each.", [80, 130]],
] as const) {
  addWork({
    stableCode: `ACT-WRITEUP-${code(lab)}`, typeKey: "practice", learningModuleCode: modules[index].stableCode,
    title, summary, topicActions: actions(coveredTopics[index].slice(0, 2), "practiced"),
    milestoneTemplates: [milestone("release", "Write-up opens", labCode(lab), "14:00", -1),
      milestone("due", "Write-up due", labCode(lab), "18:00")],
  }, effort);
}

addWork({
  stableCode: "ACT-TEAM-PROJECT", typeKey: "practice", learningModuleCode: modules[3].stableCode,
  title: "Team Station Data Brief", summary: "Agree on a comparison, audit the records, and submit a joint chart and evidence brief.",
  topicActions: actions(coveredTopics[3].slice(0, 6), "assessed"),
  milestoneTemplates: [
    milestone("release", "Question and sources open", lectureCode(10), "12:00"),
    milestone("phase_release", "Chart drafting opens", lectureCode(12), "12:00"),
    milestone("due", "Team brief due", lectureCode(14), "18:00"),
  ],
}, [180, 300]);

addWork({
  stableCode: "ACT-FINAL-PROJECT", typeKey: "practice", learningModuleCode: modules[7].stableCode,
  title: "Independent Analysis Report", summary: "Compare predictions for a dataset of interest and deliver a short report supported by evaluation results.",
  topicActions: actions(coveredTopics[7].filter(topic => !practiceOnly.has(topic.title)), "assessed"),
  milestoneTemplates: [
    milestone("release", "Question proposal opens", lectureCode(21), "12:00"),
    milestone("phase_release", "Analysis and evaluation open", lectureCode(25), "12:00"),
    milestone("due", "Final report due", lectureCode(27), "19:00"),
  ],
}, [300, 480]);

addWork({
  stableCode: "ACT-OPEN-PRACTICE", typeKey: "practice", learningModuleCode: modules[1].stableCode,
  title: "Optional Conversion Practice", summary: "Try additional conversions and trace errors in a set of short examples.",
  topicActions: actions(coveredTopics[1].slice(0, 2), "practiced"),
  milestoneTemplates: [milestone("release", "Practice available", lectureCode(6), "12:00")],
});

addWork({
  stableCode: "ACT-SENSITIVITY-PRACTICE", typeKey: "practice", learningModuleCode: modules[5].stableCode,
  title: "Simulation Sensitivity Exercise", summary: "Vary the number of trials and compare the resulting estimates.",
  topicActions: actions(coveredTopics[5].slice(0, 2), "practiced"),
}, [35, 55]);

export const genericDemoExemplarSnapshot: ExemplarSnapshot = {
  snapshotId: "generic-intro-data-science-v2",
  course: {
    title: "Introduction to Data Science",
    number: "IDS 101",
    description: "Use programming, visualization, and statistics to investigate data and communicate evidence.",
  },
  activityTypes: [
    ...demoMeetingPatterns.map(({ key, label }) => ({ key, label, behaviorFamily: "meeting" as const })),
    { key: "practice", label: "Coursework", behaviorFamily: "coursework" },
    { key: "check", label: "Knowledge Check", behaviorFamily: "assessment" },
  ],
  learningModules: modules,
  topics: moduleTopics.flat(),
  activities: [...lectures, ...labs, ...work],
};
