import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  generateAssessment,
  gradeAssessment,
  stripAssessmentAnswers,
  type AssessmentCategory,
} from "../src/lib/assessments.ts";

describe("Aptitude & Coding assessment generator", () => {
  it("generates unique questions with 4 distinct options across every category", () => {
    const categories: AssessmentCategory[] = ["mixed", "quant", "logical", "coding", "core_cs"];
    for (const category of categories) {
      for (const difficulty of ["mixed", "easy", "medium", "hard"] as const) {
        const res = generateAssessment({
          category,
          difficulty,
          count: 10,
          skills: ["Java", "Python", "SQL"],
          targetRole: "Java Backend Developer",
        });
        assert.equal(res.questions.length, 10, `Expected 10 questions for ${category}/${difficulty}`);
        assert.ok(res.durationMinutes >= 5);
        const prompts = new Set<string>();
        for (const q of res.questions) {
          assert.ok(q.prompt.trim().length > 10);
          assert.ok(q.explanation.trim().length > 10);
          assert.equal(q.options.length, 4);
          assert.equal(new Set(q.options).size, 4, `Duplicate options in ${q.id}: ${JSON.stringify(q.options)}`);
          assert.ok(Number.isInteger(q.correctIndex) && q.correctIndex >= 0 && q.correctIndex < 4);
          const promptKey = `${q.prompt}\n${q.code ?? ""}`;
          assert.equal(prompts.has(promptKey), false, `Duplicate prompt in ${category}/${difficulty}`);
          prompts.add(promptKey);
        }
      }
    }
  });

  it("strips answer keys before sending questions to client and grades accurately", () => {
    const generated = generateAssessment({ category: "coding", difficulty: "mixed", count: 5 });
    const stripped = stripAssessmentAnswers(generated.questions);
    assert.equal(stripped.length, 5);
    for (const sq of stripped) {
      assert.equal("correctIndex" in sq, false);
      assert.equal("explanation" in sq, false);
    }

    const answers: Record<string, number> = {};
    // Answer first 3 correctly, 4th wrong, leave 5th unanswered
    for (let i = 0; i < 3; i++) {
      answers[generated.questions[i]!.id] = generated.questions[i]!.correctIndex;
    }
    answers[generated.questions[3]!.id] = (generated.questions[3]!.correctIndex + 1) % 4;

    const graded = gradeAssessment(generated.questions, answers);
    assert.equal(graded.correctCount, 3);
    assert.equal(graded.totalQuestions, 5);
    assert.equal(graded.score, 60);
    assert.equal(graded.results[3]!.isCorrect, false);
    assert.equal(graded.results[4]!.selectedIndex, null);
    assert.equal(graded.results[4]!.isCorrect, false);
    assert.ok(graded.weakTopics.length >= 1);
  });
});
