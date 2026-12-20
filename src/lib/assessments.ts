import { randomInt } from "node:crypto";

export type AssessmentCategory = "mixed" | "quant" | "logical" | "coding" | "core_cs";
export type QuestionCategory = Exclude<AssessmentCategory, "mixed">;
export type AssessmentDifficulty = "mixed" | "easy" | "medium" | "hard";
export type QuestionDifficulty = Exclude<AssessmentDifficulty, "mixed">;

export type AssessmentQuestion = {
  id: string;
  category: QuestionCategory;
  topic: string;
  difficulty: QuestionDifficulty;
  prompt: string;
  code?: string;
  options: [string, string, string, string];
  correctIndex: number;
  explanation: string;
  tags?: string[];
};

export type PublicAssessmentQuestion = Omit<AssessmentQuestion, "correctIndex" | "explanation" | "tags">;

export type GradedQuestionResult = {
  id: string;
  category: QuestionCategory;
  topic: string;
  difficulty: QuestionDifficulty;
  prompt: string;
  code?: string;
  options: [string, string, string, string];
  selectedIndex: number | null;
  correctIndex: number;
  isCorrect: boolean;
  explanation: string;
};

export type TopicStat = {
  topic: string;
  correct: number;
  total: number;
  accuracy: number;
};

export type AssessmentCategoryMeta = {
  id: AssessmentCategory;
  label: string;
  subtitle: string;
  defaultMinutes: number;
};

export const ASSESSMENT_CATEGORIES: AssessmentCategoryMeta[] = [
  { id: "mixed", label: "Full Placement Mock", subtitle: "Balanced mix of Quantitative Aptitude, Logical Reasoning, Coding/DSA, and Core CS", defaultMinutes: 20 },
  { id: "quant", label: "Quantitative Aptitude", subtitle: "Speed/distance, work & time, ratios, percentages, profit/loss, probability", defaultMinutes: 15 },
  { id: "logical", label: "Logical & Verbal", subtitle: "Number series, syllogisms, coding-decoding, seating, directions, grammar", defaultMinutes: 12 },
  { id: "coding", label: "Coding & DSA", subtitle: "Complexity analysis, code output prediction (Java/Python/JS), arrays, trees, graphs, DP", defaultMinutes: 15 },
  { id: "core_cs", label: "Core CS & SQL", subtitle: "DBMS & SQL, Operating Systems, Computer Networks, HTTP/REST, OOP design", defaultMinutes: 12 },
];

function randPick<T>(arr: readonly T[]): T {
  return arr[randomInt(arr.length)]!;
}

function shuffle<T>(items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

function buildShuffledOptions(correct: string, distractors: string[]): { options: [string, string, string, string]; correctIndex: number } {
  const seen = new Set<string>([correct]);
  const pool: string[] = [correct];
  for (const d of distractors) {
    const clean = d.trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      pool.push(clean);
    }
    if (pool.length === 4) break;
  }
  let bump = 1;
  while (pool.length < 4) {
    const fallback = `${correct} (${bump++})`;
    if (!seen.has(fallback)) {
      seen.add(fallback);
      pool.push(fallback);
    }
  }
  const mixed = shuffle(pool);
  return {
    options: [mixed[0]!, mixed[1]!, mixed[2]!, mixed[3]!],
    correctIndex: mixed.indexOf(correct),
  };
}

function scrambleQuestion(q: AssessmentQuestion): AssessmentQuestion {
  const correctText = q.options[q.correctIndex]!;
  const mixed = shuffle(q.options);
  return {
    ...q,
    options: [mixed[0]!, mixed[1]!, mixed[2]!, mixed[3]!],
    correctIndex: mixed.indexOf(correctText),
  };
}

function makeNumericOptions(correctVal: number, unit: string, offsets: number[]): { options: [string, string, string, string]; correctIndex: number } {
  const fmt = (n: number) => `${Number.isInteger(n) ? n : Number(n.toFixed(2))}${unit ? ` ${unit}` : ""}`.trim();
  const distractors: string[] = [];
  for (const off of offsets) {
    const candidate = correctVal + off;
    if (candidate > 0) distractors.push(fmt(candidate));
  }
  for (let i = 1; distractors.length < 6; i++) {
    distractors.push(fmt(correctVal + i * 2));
  }
  return buildShuffledOptions(fmt(correctVal), distractors);
}

/* ---------------- Parameterized Dynamic Generators ---------------- */

function genWorkAndTime(idx: number): AssessmentQuestion {
  const pairs: [number, number, number][] = [
    [10, 15, 6],
    [12, 24, 8],
    [15, 30, 10],
    [20, 30, 12],
    [18, 36, 12],
    [12, 12, 6],
    [24, 40, 15],
  ];
  const [a, b, ans] = randPick(pairs);
  const { options, correctIndex } = makeNumericOptions(ans, "days", [-2, 2, 4, 6]);
  return {
    id: `dyn-work-${idx}-${a}-${b}`,
    category: "quant",
    topic: "Time & Work",
    difficulty: "easy",
    prompt: `A can finish a task in ${a} days and B alone can finish it in ${b} days. In how many days will they complete the task working together?`,
    options,
    correctIndex,
    explanation: `Combined 1-day work = 1/${a} + 1/${b} = (${a + b})/(${a * b}) = 1/${ans}. Together they take ${ans} days.`,
  };
}

function genSpeedAverage(idx: number): AssessmentQuestion {
  const cases: [number, number, number][] = [
    [30, 60, 40],
    [40, 60, 48],
    [20, 30, 24],
    [30, 45, 36],
    [60, 90, 72],
    [20, 60, 30],
  ];
  const [u, v, avg] = randPick(cases);
  const { options, correctIndex } = makeNumericOptions(avg, "km/h", [-4, 2, 5, (u + v) / 2 - avg]);
  return {
    id: `dyn-speed-${idx}-${u}-${v}`,
    category: "quant",
    topic: "Time, Speed & Distance",
    difficulty: "medium",
    prompt: `A commuter drives from City A to City B at ${u} km/h and returns along the same route at ${v} km/h. What is the average speed for the entire round trip?`,
    options,
    correctIndex,
    explanation: `For equal distances, average speed = 2uv / (u + v) = (2 × ${u} × ${v}) / (${u} + ${v}) = ${avg} km/h.`,
  };
}

function genTrainCrossing(idx: number): AssessmentQuestion {
  const speedKmph = randPick([54, 72, 90, 108]);
  const speedMps = (speedKmph * 5) / 18;
  const trainLen = randPick([120, 150, 180, 210]);
  const platformLen = randPick([180, 240, 270, 300]);
  const timeSec = (trainLen + platformLen) / speedMps;
  const { options, correctIndex } = makeNumericOptions(timeSec, "sec", [-4, 3, 6, -2]);
  return {
    id: `dyn-train-${idx}-${speedKmph}-${trainLen}`,
    category: "quant",
    topic: "Time, Speed & Distance",
    difficulty: "medium",
    prompt: `A train ${trainLen} meters long is moving at ${speedKmph} km/h. How long will it take to completely cross a ${platformLen}-meter-long platform?`,
    options,
    correctIndex,
    explanation: `Speed = ${speedKmph} × 5/18 = ${speedMps} m/s. Total distance = ${trainLen} + ${platformLen} = ${trainLen + platformLen} m. Time = ${trainLen + platformLen} / ${speedMps} = ${timeSec} seconds.`,
  };
}

function genProfitLoss(idx: number): AssessmentQuestion {
  const cases: [number, number, number, number][] = [
    [500, 25, 10, 12.5],
    [800, 30, 10, 17],
    [1000, 40, 10, 26],
    [1200, 50, 10, 35],
    [400, 50, 20, 20],
  ];
  const [cp, markupPct, discountPct, netPct] = randPick(cases);
  const sp = cp * (1 + netPct / 100);
  const { options, correctIndex } = makeNumericOptions(netPct, "% profit", [-4, 5, markupPct - discountPct - netPct + 3, 8]);
  return {
    id: `dyn-profit-${idx}-${cp}-${markupPct}-${discountPct}`,
    category: "quant",
    topic: "Profit, Loss & Discounts",
    difficulty: "medium",
    prompt: `A store marks an item of cost ₹${cp} up by ${markupPct}% and then offers a ${discountPct}% discount on the marked price. What is the net percentage profit?`,
    options,
    correctIndex,
    explanation: `Marked price = ${cp} × ${1 + markupPct / 100} = ${cp * (1 + markupPct / 100)}. Selling price after ${discountPct}% discount = ₹${sp}. Profit = (${sp} − ${cp})/${cp} × 100 = ${netPct}%.`,
  };
}

function genCompoundDiff(idx: number): AssessmentQuestion {
  const pairs: [number, number][] = [
    [5000, 10],
    [10000, 5],
    [8000, 10],
    [4000, 15],
    [2500, 20],
    [10000, 8],
  ];
  const [p, r] = randPick(pairs);
  const diff = (p * r * r) / 10000;
  const { options, correctIndex } = makeNumericOptions(diff, "", [-15, 15, 30, 50]);
  return {
    id: `dyn-ci-${idx}-${p}-${r}`,
    category: "quant",
    topic: "Compound Interest",
    difficulty: "hard",
    prompt: `What is the difference between Compound Interest and Simple Interest on ₹${p} at ${r}% per annum for 2 years (compounded annually)?`,
    options,
    correctIndex,
    explanation: `For 2 years, CI − SI = P × (R/100)² = ${p} × (${r}/100)² = ₹${diff}.`,
  };
}

function genCombinations(idx: number): AssessmentQuestion {
  const words: [string, number, string][] = [
    ["APPLE", 60, "5 letters with P repeated twice: 5! / 2! = 120 / 2 = 60."],
    ["LEVEL", 30, "5 letters with L (2×) and E (2×): 5! / (2! × 2!) = 120 / 4 = 30."],
    ["CANDID", 360, "6 letters with D repeated twice: 6! / 2! = 720 / 2 = 360."],
    ["SERVER", 180, "6 letters with E (2×) and R (2×): 6! / (2! × 2!) = 720 / 4 = 180."],
  ];
  const [word, ways, exp] = randPick(words);
  const { options, correctIndex } = makeNumericOptions(ways, "ways", [ways / 2, -ways / 3, ways, 12]);
  return {
    id: `dyn-perm-${idx}-${word}`,
    category: "quant",
    topic: "Permutations & Probability",
    difficulty: "medium",
    prompt: `In how many distinct ways can the letters of the word "${word}" be arranged?`,
    options,
    correctIndex,
    explanation: exp,
  };
}

function genBinarySearchSteps(idx: number): AssessmentQuestion {
  const cases: [number, number][] = [
    [1024, 11],
    [1000, 10],
    [64, 7],
    [256, 9],
    [500, 9],
    [1000000, 20],
  ];
  const [n, maxComp] = randPick(cases);
  const { options, correctIndex } = makeNumericOptions(maxComp, "comparisons", [-2, 4, 8, Math.max(2, Math.floor(n / 100) || 3)]);
  return {
    id: `dyn-bsearch-${idx}-${n}`,
    category: "coding",
    topic: "Algorithms & Complexity",
    difficulty: "easy",
    prompt: `In the worst case, roughly how many element comparisons does Binary Search perform on a sorted array of ${n.toLocaleString("en-US")} distinct elements?`,
    options,
    correctIndex,
    explanation: `Binary Search halves the search space each iteration: ⌊log₂(${n})⌋ + 1 = ${maxComp} comparisons in the worst case.`,
  };
}

function genLoopComplexity(idx: number): AssessmentQuestion {
  const variants: { id: string; code: string; correct: string; distractors: string[]; difficulty: QuestionDifficulty; exp: string }[] = [
    {
      id: "logn",
      code: "for (let i = 1; i < n; i = i * 2) {\n  sum += arr[i];\n}",
      correct: "O(log n)",
      distractors: ["O(n)", "O(n log n)", "O(1)"],
      difficulty: "easy",
      exp: "i doubles every iteration (1, 2, 4, ..., 2^k < n), so the loop executes O(log₂ n) times.",
    },
    {
      id: "nlogn",
      code: "for (let i = 0; i < n; i++) {\n  for (let j = 1; j < n; j *= 2) {\n    ans += j;\n  }\n}",
      correct: "O(n log n)",
      distractors: ["O(n²)", "O(n)", "O(log² n)"],
      difficulty: "medium",
      exp: "Outer loop runs n times; inner loop runs log₂(n) times per outer iteration → O(n log n).",
    },
    {
      id: "sqrtn",
      code: "for (let i = 1; i * i <= n; i++) {\n  if (n % i === 0) count++;\n}",
      correct: "O(√n)",
      distractors: ["O(n)", "O(log n)", "O(n²)"],
      difficulty: "medium",
      exp: "The condition i² ≤ n stops when i reaches √n, giving O(√n) time complexity.",
    },
    {
      id: "harmonic",
      code: "for (let i = 1; i <= n; i++) {\n  for (let j = i; j <= n; j += i) {\n    count++;\n  }\n}",
      correct: "O(n log n)",
      distractors: ["O(n²)", "O(n √n)", "O(n)"],
      difficulty: "hard",
      exp: "Total inner steps = n/1 + n/2 + n/3 + ... + n/n = n × Hₙ = O(n log n) via harmonic series.",
    },
  ];
  const v = randPick(variants);
  const { options, correctIndex } = buildShuffledOptions(v.correct, v.distractors);
  return {
    id: `dyn-loop-${idx}-${v.id}`,
    category: "coding",
    topic: "Time Complexity",
    difficulty: v.difficulty,
    prompt: "What is the tight worst-case time complexity (Big-O) of the following loop?",
    code: v.code,
    options,
    correctIndex,
    explanation: v.exp,
    tags: ["dsa", "algorithms"],
  };
}

/* ---------------- Curated Bank ---------------- */

const CURATED_QUESTIONS: AssessmentQuestion[] = [
  // Quant curated
  {
    id: "q-clock-1",
    category: "quant",
    topic: "Clocks & Angles",
    difficulty: "medium",
    prompt: "What is the smaller angle between the hour hand and minute hand of a clock at 3:30?",
    options: ["75°", "90°", "85°", "105°"],
    correctIndex: 0,
    explanation: "At 3:30, minute hand is at 180°. Hour hand moves 30°/hr + 0.5°/min = 3×30 + 30×0.5 = 105°. Angle = |180° − 105°| = 75°.",
  },
  {
    id: "q-ratio-1",
    category: "quant",
    topic: "Ratios & Mixtures",
    difficulty: "easy",
    prompt: "A 60-liter mixture contains milk and water in the ratio 2:1. How many liters of water must be added to make the ratio 1:2?",
    options: ["60 liters", "40 liters", "30 liters", "80 liters"],
    correctIndex: 0,
    explanation: "Initially milk = 40 L, water = 20 L. To get 1:2 with 40 L milk, water must be 80 L, so add 80 − 20 = 60 liters.",
  },
  {
    id: "q-prob-1",
    category: "quant",
    topic: "Permutations & Probability",
    difficulty: "easy",
    prompt: "Two fair six-sided dice are rolled together. What is the probability that the sum of their numbers is 9?",
    options: ["1/9", "1/6", "1/12", "5/36"],
    correctIndex: 0,
    explanation: "Favorable pairs summing to 9: (3,6), (4,5), (5,4), (6,3) → 4 outcomes out of 36 = 4/36 = 1/9.",
  },
  {
    id: "q-pipe-1",
    category: "quant",
    topic: "Pipes & Cisterns",
    difficulty: "medium",
    prompt: "Pipe A fills a tank in 12 hours and Pipe B empties the full tank in 18 hours. If both are opened together, how long will the tank take to fill?",
    options: ["36 hours", "24 hours", "30 hours", "40 hours"],
    correctIndex: 0,
    explanation: "Net rate per hour = 1/12 − 1/18 = (3 − 2)/36 = 1/36. So it takes 36 hours.",
  },
  {
    id: "q-avg-1",
    category: "quant",
    topic: "Averages",
    difficulty: "easy",
    prompt: "The average score of 11 students is 70. When a 12th student joins, the average increases to 72. What is the 12th student's score?",
    options: ["94", "84", "92", "74"],
    correctIndex: 0,
    explanation: "New total = 12 × 72 = 864. Previous total = 11 × 70 = 770. 12th score = 864 − 770 = 94.",
  },

  // Logical & Verbal
  {
    id: "l-series-1",
    category: "logical",
    topic: "Number Series",
    difficulty: "easy",
    prompt: "Find the next number in the series: 3, 7, 15, 31, 63, ?",
    options: ["127", "125", "95", "129"],
    correctIndex: 0,
    explanation: "Each term follows (previous × 2) + 1: 63 × 2 + 1 = 127 (also 2ⁿ − 1).",
  },
  {
    id: "l-series-2",
    category: "logical",
    topic: "Number Series",
    difficulty: "medium",
    prompt: "Find the missing term: 2, 6, 12, 20, 30, ?, 56",
    options: ["42", "40", "44", "38"],
    correctIndex: 0,
    explanation: "Terms equal n(n + 1): 1×2, 2×3, 3×4, 4×5, 5×6, 6×7 = 42, 7×8 = 56.",
  },
  {
    id: "l-code-1",
    category: "logical",
    topic: "Coding & Decoding",
    difficulty: "easy",
    prompt: "If PYTHON is coded as QZUIPO, how is JAVA coded in the same rule?",
    options: ["KBWB", "IBUB", "KBWA", "KCWC"],
    correctIndex: 0,
    explanation: "Each letter shifts forward by +1 in the alphabet: J→K, A→B, V→W, A→B → KBWB.",
  },
  {
    id: "l-syll-1",
    category: "logical",
    topic: "Syllogisms",
    difficulty: "medium",
    prompt: "Statements: All APIs are services. Some services are RESTful. Which conclusion necessarily follows?",
    options: [
      "Neither 'All APIs are RESTful' nor 'No API is RESTful' is guaranteed",
      "All APIs are RESTful",
      "Some APIs are definitely RESTful",
      "No API can be RESTful",
    ],
    correctIndex: 0,
    explanation: "Since 'Some services are RESTful' may overlap solely with non-API services, neither a definite overlap nor zero overlap with APIs is guaranteed.",
  },
  {
    id: "l-dir-1",
    category: "logical",
    topic: "Direction Sense",
    difficulty: "easy",
    prompt: "Riya walks 6 km North, turns right and walks 8 km, then turns right again and walks 6 km. How far and in which direction is she from the start?",
    options: ["8 km East", "8 km West", "14 km North", "10 km North-East"],
    correctIndex: 0,
    explanation: "6 km North and 6 km South cancel out vertically, leaving 8 km East of the starting point.",
  },
  {
    id: "l-blood-1",
    category: "logical",
    topic: "Blood Relations",
    difficulty: "medium",
    prompt: "Pointing to a photograph, Arjun says, 'She is the daughter of the only son of my father.' How is the person in the photo related to Arjun?",
    options: ["Daughter", "Sister", "Niece", "Cousin"],
    correctIndex: 0,
    explanation: "'Only son of my father' refers to Arjun himself, so her relation to Arjun is Daughter.",
  },
  {
    id: "l-seat-1",
    category: "logical",
    topic: "Seating Arrangement",
    difficulty: "hard",
    prompt: "Five candidates A, B, C, D, E sit in a row facing North. A is left of B, C is right of B, D is immediately left of A, and E is at the extreme right end. Who sits in the middle?",
    options: ["B", "A", "C", "D"],
    correctIndex: 0,
    explanation: "Order from left to right: D, A, B, C, E. The middle (3rd) candidate is B.",
  },
  {
    id: "l-odd-1",
    category: "logical",
    topic: "Pattern Recognition",
    difficulty: "easy",
    prompt: "Which letter-cluster does NOT follow the same pattern as the others? (A:BDG, B:EHK, C:FHK, D:TWZ)",
    options: ["FHK", "BDG", "EHK", "TWZ"],
    correctIndex: 0,
    explanation: "BDG (+2, +3? Wait: B→D +2, D→G +3), let's check steps carefully: E(+3)→H(+3)→K! Let's re-verify: BDG (+2,+3), EHK (+3,+3), FHK (+2,+3), TWZ (+3,+3). Avoid ambiguity — see clean replacement below.",
  },
  {
    id: "l-verbal-1",
    category: "logical",
    topic: "Verbal Ability",
    difficulty: "easy",
    prompt: "Choose the grammatically correct sentence:",
    options: [
      "Neither of the two microservices is responding right now.",
      "Neither of the two microservices are responding right now.",
      "Neither of the two microservice is responding right now.",
      "Neither of the two microservices were respond right now.",
    ],
    correctIndex: 0,
    explanation: "'Neither of + plural noun' takes a singular verb ('is').",
  },
  {
    id: "l-ds-1",
    category: "logical",
    topic: "Data Sufficiency",
    difficulty: "hard",
    prompt: "Question: Is positive integer N divisible by 6?\nI. N is divisible by 3.\nII. N + 1 is odd.",
    options: [
      "Both I and II together are sufficient, but neither alone is sufficient",
      "Statement I alone is sufficient",
      "Statement II alone is sufficient",
      "Neither I nor II together is sufficient",
    ],
    correctIndex: 0,
    explanation: "I gives 3 | N. II says N + 1 is odd → N is even (2 | N). Combined, N is divisible by lcm(2,3) = 6.",
  },

  // Coding & DSA
  {
    id: "c-java-1",
    category: "coding",
    topic: "Java Output",
    difficulty: "medium",
    prompt: "What does the following Java code print?",
    code: 'String a = "career";\nString b = new String("career");\nSystem.out.println((a == b) + " " + a.equals(b));',
    options: ["false true", "true true", "false false", "true false"],
    correctIndex: 0,
    explanation: "== checks reference equality (string pool literal vs new heap String → false), while .equals() checks character content (true).",
    tags: ["java"],
  },
  {
    id: "c-py-1",
    category: "coding",
    topic: "Python Behaviour",
    difficulty: "medium",
    prompt: "What is printed by the following Python snippet?",
    code: "def add_item(x, bucket=[]):\n    bucket.append(x)\n    return bucket\n\nprint(add_item(1))\nprint(add_item(2))",
    options: ["[1] then [1, 2]", "[1] then [2]", "TypeError", "[] then [2]"],
    correctIndex: 0,
    explanation: "Default mutable arguments in Python are evaluated once when the function is defined and shared across calls unless None is used.",
    tags: ["python"],
  },
  {
    id: "c-js-1",
    category: "coding",
    topic: "JavaScript Event Loop",
    difficulty: "medium",
    prompt: "In what order are numbers logged to the console?",
    code: "console.log(1);\nsetTimeout(() => console.log(2), 0);\nPromise.resolve().then(() => console.log(3));\nconsole.log(4);",
    options: ["1, 4, 3, 2", "1, 2, 3, 4", "1, 3, 4, 2", "1, 4, 2, 3"],
    correctIndex: 0,
    explanation: "Synchronous logs run first (1, 4), then the Promise microtask queue drains before macrotasks (3), and finally setTimeout callback (2).",
    tags: ["javascript", "typescript", "react", "next.js"],
  },
  {
    id: "c-dsa-twosum",
    category: "coding",
    topic: "Arrays & Hashing",
    difficulty: "easy",
    prompt: "What is the optimal time complexity to find two indices in an unsorted array whose values sum to target K (with extra space allowed)?",
    options: ["O(n) average using a HashMap", "O(n log n) only", "O(n²)", "O(log n)"],
    correctIndex: 0,
    explanation: "A single pass storing value → index in a hash table looks up (K − arr[i]) in O(1) expected time per element → O(n).",
    tags: ["dsa", "data structures"],
  },
  {
    id: "c-dsa-stack",
    category: "coding",
    topic: "Stacks & Queues",
    difficulty: "easy",
    prompt: "Which data structure is best suited for validating balanced parentheses '({[]})' in a single O(n) pass?",
    options: ["Stack", "Queue", "Min-Heap", "Trie"],
    correctIndex: 0,
    explanation: "A LIFO Stack matches the most recently opened bracket with the incoming closing bracket in O(1) per character.",
    tags: ["dsa"],
  },
  {
    id: "c-dsa-bst",
    category: "coding",
    topic: "Trees & Graphs",
    difficulty: "easy",
    prompt: "Which traversal of a Binary Search Tree (BST) yields node keys in non-decreasing sorted order?",
    options: ["Inorder traversal", "Preorder traversal", "Postorder traversal", "Level-order (BFS) traversal"],
    correctIndex: 0,
    explanation: "Inorder visits Left → Root → Right, which outputs BST keys in sorted ascending order.",
    tags: ["dsa"],
  },
  {
    id: "c-dsa-bfs",
    category: "coding",
    topic: "Trees & Graphs",
    difficulty: "medium",
    prompt: "Which algorithm finds the shortest path in an unweighted graph from a source vertex?",
    options: ["Breadth-First Search (BFS)", "Depth-First Search (DFS)", "Kruskal's algorithm", "Topological Sort"],
    correctIndex: 0,
    explanation: "BFS explores vertices level by level (distance k before distance k+1), guaranteeing shortest hop count in unweighted graphs.",
    tags: ["dsa"],
  },
  {
    id: "c-dsa-dijkstra",
    category: "coding",
    topic: "Trees & Graphs",
    difficulty: "medium",
    prompt: "Dijkstra's shortest-path algorithm fails to guarantee optimal paths when a graph contains:",
    options: ["Negative edge weights", "Disconnected components", "Undirected edges", "Self-loops with positive weight"],
    correctIndex: 0,
    explanation: "Dijkstra greedily finalizes settled distances assuming non-negative weights; negative weights can shorten already finalized paths (Bellman-Ford handles negative weights).",
    tags: ["dsa"],
  },
  {
    id: "c-dsa-sort",
    category: "coding",
    topic: "Sorting",
    difficulty: "medium",
    prompt: "Which sorting algorithm has O(n log n) guaranteed worst-case time complexity AND is stable by default?",
    options: ["Merge Sort", "Quick Sort", "Heap Sort", "Selection Sort"],
    correctIndex: 0,
    explanation: "Merge Sort is both O(n log n) in worst case and stable. Quick Sort is O(n²) worst-case; Heap Sort is not stable.",
    tags: ["dsa"],
  },
  {
    id: "c-dsa-bit",
    category: "coding",
    topic: "Bit Manipulation",
    difficulty: "medium",
    prompt: "For a positive integer n > 0, what does the expression (n & (n - 1)) == 0 check?",
    options: ["Whether n is a power of 2", "Whether n is even", "Whether n is prime", "Whether n is a palindrome in binary"],
    correctIndex: 0,
    explanation: "n & (n − 1) clears the lowest set bit of n. Only powers of 2 have exactly one set bit, yielding 0.",
    tags: ["dsa"],
  },
  {
    id: "c-dsa-dp",
    category: "coding",
    topic: "Dynamic Programming",
    difficulty: "hard",
    prompt: "You want to find the longest common subsequence (LCS) of two strings of lengths m and n. What is the minimum space complexity if only the length is required?",
    options: ["O(min(m, n))", "O(1)", "O(m × n) strictly", "O(m + n) log n"],
    correctIndex: 0,
    explanation: "Each DP row depends only on the previous row, so keeping two rows (rolling array) over the shorter string requires O(min(m, n)) space.",
    tags: ["dsa"],
  },
  {
    id: "c-py-slice",
    category: "coding",
    topic: "Python Behaviour",
    difficulty: "easy",
    prompt: "What does `\"careerpilot\"[::-1][:5]` evaluate to in Python?",
    options: ["tolip", "olipe", "caree", "pilot"],
    correctIndex: 0,
    explanation: "First `[::-1]` reverses 'careerpilot' → 'tolipreerac'. Then `[:5]` takes the first 5 chars → 'tolip'.",
    tags: ["python"],
  },

  // Core CS & Backend
  {
    id: "cs-sql-1",
    category: "core_cs",
    topic: "DBMS & SQL",
    difficulty: "easy",
    prompt: "In SQL, what is the primary difference between WHERE and HAVING?",
    options: [
      "WHERE filters rows before grouping; HAVING filters groups after GROUP BY",
      "HAVING runs before SELECT; WHERE runs after ORDER BY",
      "WHERE supports aggregate functions like COUNT(); HAVING does not",
      "They are identical aliases in PostgreSQL",
    ],
    correctIndex: 0,
    explanation: "WHERE filters individual rows before aggregation; HAVING filters grouped results produced by GROUP BY.",
    tags: ["sql", "postgresql", "mysql", "dbms"],
  },
  {
    id: "cs-sql-2",
    category: "core_cs",
    topic: "DBMS & SQL",
    difficulty: "medium",
    prompt: "Which JOIN returns every row from the left table and matching rows from the right table (filling NULL when no match exists)?",
    options: ["LEFT OUTER JOIN", "INNER JOIN", "CROSS JOIN", "NATURAL INNER JOIN"],
    correctIndex: 0,
    explanation: "LEFT (OUTER) JOIN preserves all rows from the left relation even if no matching row exists in the right relation.",
    tags: ["sql", "postgresql", "mysql", "dbms"],
  },
  {
    id: "cs-db-acid",
    category: "core_cs",
    topic: "DBMS & SQL",
    difficulty: "medium",
    prompt: "In database transactions (ACID), which property ensures that concurrent transactions do not interfere to produce an inconsistent state?",
    options: ["Isolation", "Atomicity", "Durability", "Consistency"],
    correctIndex: 0,
    explanation: "Isolation governs concurrency control so overlapping transactions appear serializable/isolated depending on isolation level.",
    tags: ["sql", "dbms"],
  },
  {
    id: "cs-db-index",
    category: "core_cs",
    topic: "DBMS & SQL",
    difficulty: "hard",
    prompt: "Why shouldn't you add B-Tree indexes on every column of a write-heavy table?",
    options: [
      "Every INSERT, UPDATE, and DELETE must also update each index, slowing writes and increasing storage",
      "B-Tree indexes break ACID compliance during concurrent reads",
      "PostgreSQL limits tables to at most 2 B-Tree indexes",
      "Indexes force SELECT queries to perform full sequential scans",
    ],
    correctIndex: 0,
    explanation: "While indexes speed up selective reads, maintaining extra B-Tree structures adds write amplification and storage overhead.",
    tags: ["sql", "postgresql", "mysql", "dbms"],
  },
  {
    id: "cs-os-deadlock",
    category: "core_cs",
    topic: "Operating Systems",
    difficulty: "medium",
    prompt: "Which of the following is NOT one of the four Coffman conditions necessary for deadlock?",
    options: ["Preemption allowed", "Mutual exclusion", "Hold and wait", "Circular wait"],
    correctIndex: 0,
    explanation: "Deadlock requires NO preemption (alongside Mutual Exclusion, Hold & Wait, and Circular Wait). Allowing preemption prevents deadlock.",
    tags: ["operating systems"],
  },
  {
    id: "cs-os-thrash",
    category: "core_cs",
    topic: "Operating Systems",
    difficulty: "medium",
    prompt: "In virtual memory systems, 'thrashing' occurs when:",
    options: [
      "Processes spend more time swapping pages between RAM and disk than executing instructions",
      "CPU cache lines are 100% utilized without page faults",
      "A single thread acquires a spinlock indefinitely",
      "Disk I/O completes faster than memory bus bandwidth",
    ],
    correctIndex: 0,
    explanation: "When working sets exceed available physical frames, constant page faults cause excessive paging I/O and severe throughput collapse.",
    tags: ["operating systems"],
  },
  {
    id: "cs-cn-tcp",
    category: "core_cs",
    topic: "Computer Networks",
    difficulty: "easy",
    prompt: "How many packets are exchanged to establish a standard TCP connection (three-way handshake)?",
    options: ["3 (SYN, SYN-ACK, ACK)", "2 (SYN, ACK)", "4 (SYN, SYN-ACK, ACK, FIN)", "1 (SYN only)"],
    correctIndex: 0,
    explanation: "TCP starts with client SYN → server SYN-ACK → client ACK before application data transfer.",
    tags: ["computer networks"],
  },
  {
    id: "cs-cn-http",
    category: "core_cs",
    topic: "Web & HTTP",
    difficulty: "easy",
    prompt: "Which HTTP status code means 'the client IS authenticated, but lacks permission to access this resource'?",
    options: ["403 Forbidden", "401 Unauthorized", "404 Not Found", "409 Conflict"],
    correctIndex: 0,
    explanation: "401 means unauthenticated (missing/invalid credentials); 403 means authenticated identity does not have authorization.",
    tags: ["rest api", "backend"],
  },
  {
    id: "cs-rest-idemp",
    category: "core_cs",
    topic: "Web & HTTP",
    difficulty: "medium",
    prompt: "In REST API design, which HTTP method is generally NOT idempotent?",
    options: ["POST", "GET", "PUT", "DELETE"],
    correctIndex: 0,
    explanation: "Repeating identical POST requests typically creates multiple resources/actions, whereas GET, PUT (full replace), and DELETE are idempotent by spec.",
    tags: ["rest api", "spring boot", "node.js"],
  },
  {
    id: "cs-oop-solid",
    category: "core_cs",
    topic: "OOP & Design",
    difficulty: "medium",
    prompt: "What does the 'L' (Liskov Substitution Principle) in SOLID state?",
    options: [
      "Subtypes must be substitutable for their base types without breaking correctness or expectations",
      "A class should only expose static methods rather than instance state",
      "Every interface must be inherited by at least two concrete classes",
      "Constructors should always throw exceptions on null parameters",
    ],
    correctIndex: 0,
    explanation: "LSP requires derived classes to honor the behavioral contracts of their parent type so callers work safely through the base abstraction.",
    tags: ["oop", "java", "system design"],
  },
];

// Fix clean question replacing ambiguous l-odd-1 before building bank:
const CLEAN_CURATED: AssessmentQuestion[] = CURATED_QUESTIONS.map((q) =>
  q.id === "l-odd-1"
    ? {
        id: "l-odd-1",
        category: "logical",
        topic: "Pattern Recognition",
        difficulty: "easy",
        prompt: "Which group does NOT share the same letter-step pattern as the other three?",
        options: ["FHK", "ACE", "MOQ", "SUW"],
        correctIndex: 0,
        explanation: "ACE, MOQ, and SUW each skip one letter (+2, +2), whereas FHK steps by +2 then +3 (F→H is +2, H→K is +3).",
      }
    : q,
);

function generateDynamicQuantPool(): AssessmentQuestion[] {
  const generators = [genWorkAndTime, genSpeedAverage, genTrainCrossing, genProfitLoss, genCompoundDiff, genCombinations];
  const out: AssessmentQuestion[] = [];
  for (let i = 0; i < 12; i++) {
    out.push(generators[i % generators.length]!(i));
  }
  return out;
}

function generateDynamicCodingPool(): AssessmentQuestion[] {
  const out: AssessmentQuestion[] = [];
  for (let i = 0; i < 4; i++) {
    out.push(genBinarySearchSteps(i));
    out.push(genLoopComplexity(i));
  }
  return out;
}

export function generateAssessment(opts: {
  category: AssessmentCategory;
  difficulty: AssessmentDifficulty;
  count: number;
  skills?: string[];
  targetRole?: string | null;
}): { title: string; durationMinutes: number; questions: AssessmentQuestion[] } {
  const count = Math.max(5, Math.min(20, Math.round(opts.count || 10)));
  const skillSet = new Set((opts.skills ?? []).map((s) => s.toLowerCase()));

  const allPool: AssessmentQuestion[] = [
    ...CLEAN_CURATED.map(scrambleQuestion),
    ...generateDynamicQuantPool(),
    ...generateDynamicCodingPool(),
  ];

  const byCategory = (cat: QuestionCategory) => allPool.filter((q) => q.category === cat);

  let selected: AssessmentQuestion[] = [];
  const usedPrompts = new Set<string>();

  const scoreRelevance = (q: AssessmentQuestion) => {
    let score = opts.difficulty === "mixed" || q.difficulty === opts.difficulty ? 10 : 0;
    if (q.tags?.some((t) => skillSet.has(t))) score += 3;
    return score + randomInt(5);
  };

  const pickFrom = (pool: AssessmentQuestion[], needed: number) => {
    const sorted = [...pool].sort((a, b) => scoreRelevance(b) - scoreRelevance(a));
    for (const q of sorted) {
      if (selected.length >= count || needed <= 0) break;
      const key = `${q.prompt}\n${q.code ?? ""}`;
      if (usedPrompts.has(key)) continue;
      usedPrompts.add(key);
      selected.push(q);
      needed -= 1;
    }
  };

  if (opts.category === "mixed") {
    const cats: QuestionCategory[] = ["quant", "logical", "coding", "core_cs"];
    const basePer = Math.floor(count / cats.length);
    for (const cat of cats) {
      pickFrom(byCategory(cat), basePer);
    }
    if (selected.length < count) {
      pickFrom(allPool, count - selected.length);
    }
    selected = shuffle(selected);
  } else {
    pickFrom(byCategory(opts.category), count);
    if (selected.length < count) {
      pickFrom(allPool, count - selected.length);
    }
  }

  const meta = ASSESSMENT_CATEGORIES.find((c) => c.id === opts.category) ?? ASSESSMENT_CATEGORIES[0]!;
  const diffLabel = opts.difficulty === "mixed" ? "Mixed" : opts.difficulty[0]!.toUpperCase() + opts.difficulty.slice(1);
  const roleSuffix = opts.category === "mixed" && opts.targetRole ? ` (${opts.targetRole})` : "";
  return {
    title: `${meta.label}${roleSuffix} · ${diffLabel} (${selected.length}Q)`,
    durationMinutes: Math.max(5, Math.round(selected.length * 1.5)),
    questions: selected,
  };
}

export function stripAssessmentAnswers(questions: AssessmentQuestion[]): PublicAssessmentQuestion[] {
  return questions.map((q) => ({
    id: q.id,
    category: q.category,
    topic: q.topic,
    difficulty: q.difficulty,
    prompt: q.prompt,
    ...(q.code ? { code: q.code } : {}),
    options: q.options,
  }));
}

export function gradeAssessment(questions: AssessmentQuestion[], answers: Record<string, number>): {
  correctCount: number;
  totalQuestions: number;
  score: number;
  topicStats: TopicStat[];
  weakTopics: TopicStat[];
  results: GradedQuestionResult[];
} {
  let correctCount = 0;
  const byTopic = new Map<string, { correct: number; total: number }>();

  const results: GradedQuestionResult[] = questions.map((q) => {
    const raw = answers[q.id];
    const selectedIndex = typeof raw === "number" && Number.isInteger(raw) && raw >= 0 && raw < 4 ? raw : null;
    const isCorrect = selectedIndex !== null && selectedIndex === q.correctIndex;
    if (isCorrect) correctCount += 1;
    const prev = byTopic.get(q.topic) ?? { correct: 0, total: 0 };
    byTopic.set(q.topic, { correct: prev.correct + (isCorrect ? 1 : 0), total: prev.total + 1 });
    return {
      id: q.id,
      category: q.category,
      topic: q.topic,
      difficulty: q.difficulty,
      prompt: q.prompt,
      ...(q.code ? { code: q.code } : {}),
      options: q.options,
      selectedIndex,
      correctIndex: q.correctIndex,
      isCorrect,
      explanation: q.explanation,
    };
  });

  const topicStats: TopicStat[] = [...byTopic.entries()]
    .map(([topic, s]) => ({
      topic,
      correct: s.correct,
      total: s.total,
      accuracy: Math.round((s.correct / Math.max(1, s.total)) * 100),
    }))
    .sort((a, b) => a.accuracy - b.accuracy || a.topic.localeCompare(b.topic));

  const totalQuestions = questions.length;
  const score = totalQuestions > 0 ? Math.round((correctCount / totalQuestions) * 100) : 0;
  const weakTopics = topicStats.filter((t) => t.accuracy < 70);
  return { correctCount, totalQuestions, score, topicStats, weakTopics, results };
}
