// Written by hand from schemas/*.schema.json. Change a schema and this file together.

export type SublevelId =
  | "A1.1" | "A1.2" | "A2.1" | "A2.2" | "B1.1" | "B1.2"
  | "B2.1" | "B2.2" | "B2.3" | "C1.1" | "C1.2";
export type CefrLevel = "A1" | "A2" | "B1" | "B2" | "C1";
export type Skill = "speaking" | "writing" | "listening" | "reading";
export type L1 = "en" | "es";
export type Licence =
  | "original" | "CC0-1.0" | "CC-BY-4.0" | "CC-BY-SA-4.0"
  | "CC-BY-SA-3.0" | "CC-BY-2.0-FR" | "MIT" | "Apache-2.0";
export type ErrorTag =
  | "case" | "gender" | "word-order" | "verb-form"
  | "spelling" | "lexical" | "punctuation" | "style";

/** Text for the learner in both explanation languages. */
export interface Explanation {
  en: string;
  es: string;
}

/** German, with its meaning in both explanation languages. */
export interface Example extends Explanation {
  de: string;
}

export interface Source {
  name: string;
  licence: Licence;
  url?: string;
  detail?: string;
}

export interface CanDo {
  id: string;
  skill: Skill | "interaction";
  statement: Explanation;
}

export interface Theme {
  id: string;
  title: Example;
  situations: string[];
}

export interface Drill {
  type: "transform" | "complete" | "build" | "say";
  instruction?: Explanation;
  prompt: string;
  answers: string[];
}

export interface TypicalError {
  wrong: string;
  correct: string;
  l1: L1[];
  why: Explanation;
}

export interface GrammarPoint {
  id: string;
  sublevel: SublevelId;
  order: number;
  title: Example;
  explanation: Explanation;
  examples: Example[];
  typicalErrors: TypicalError[];
  prerequisites?: string[];
  errorTags?: ErrorTag[];
  drills?: Drill[];
  sources?: Source[];
}

export interface VerbForms {
  present3sg: string;
  praeteritum3sg?: string;
  partizip2: string;
  auxiliary: "haben" | "sein" | "haben/sein";
  separable: boolean;
  reflexive?: boolean;
  governs?: string;
}

interface VocabularyBase {
  id: string;
  lemma: string;
  ipa?: string;
  frequencyRank: number;
  frequencySource?: Source;
  sublevel: SublevelId;
  themes?: string[];
  translations: { en: string[]; es: string[] };
  example: Example;
  exampleSource?: Source;
  notes?: Explanation;
}

// `pos` decides which other fields exist.
export type VocabularyItem = VocabularyBase &
  (
    | { pos: "noun"; article: "der" | "die" | "das"; plural: string | null; pluralOnly?: boolean; adjectival?: boolean }
    | { pos: "verb"; verb: VerbForms }
    // `stem` only where the endings do not go on the lemma by rule (hoch: hoh); null for no endings.
    | { pos: "adjective"; stem?: string | null }
    | {
        pos:
          | "adverb" | "pronoun" | "article" | "preposition"
          | "conjunction" | "numeral" | "particle" | "interjection" | "phrase";
      }
  );

export interface TalkScenario {
  id: string;
  sublevel: SublevelId;
  theme?: string;
  title: Explanation;
  situation: Explanation;
  /** German, for the weekly conversation card. */
  situationDe?: string;
  learnerRole: string;
  partnerRole: string;
  register: "du" | "Sie";
  goals: Explanation[];
  partnerOpening: string;
  partnerFacts?: string[];
  targetGrammar?: string[];
  usefulPhrases?: Example[];
  limits: { maxPartnerWordsPerTurn: number; maxTurns: number };
  expectedPartnerBehaviour: string[];
  failureExamples: {
    partnerTurn: string;
    breaks:
      | "left-role" | "above-level" | "too-long" | "switched-language"
      | "corrected-mid-conversation" | "invented-facts" | "ignored-slow-down";
    why: string;
  }[];
  script: { learner: string; expect: string }[];
}

export interface Rubric {
  id: string;
  skill: "speaking" | "writing";
  bands: { band: number; label: string; passing: boolean }[];
  criteria: {
    id: string;
    name: Explanation;
    weight: number;
    descriptors: { band: number; descriptor: string }[];
  }[];
}

export interface Anchor {
  band: number;
  samples: {
    response: string;
    criterionBands: Record<string, number>;
    rationale: string;
    humanRated?: boolean;
  }[];
}

export interface GateItem {
  id: string;
  question: string;
  type: "true-false" | "multiple-choice" | "matching" | "short-answer";
  options?: string[];
  answer: string[];
}

interface GateTaskBase {
  id: string;
  format: string;
  instructions: string;
  instructionsGloss?: Explanation;
  minutes: number;
  points: number;
}

/** Speaking and writing are scored on a rubric; reading and listening have a fixed key. */
export type GateTask = GateTaskBase &
  (
    | {
        skill: "speaking";
        rubricId: string;
        anchors?: Anchor[];
        talkScenario?: string;
        wordCount?: { min: number; max?: number };
      }
    | {
        skill: "writing";
        rubricId: string;
        anchors?: Anchor[];
        talkScenario?: string;
        wordCount: { min: number; max?: number };
      }
    | {
        skill: "reading" | "listening";
        material: { text: string; playsAllowed?: number };
        items: GateItem[];
      }
  );

export interface GateTest {
  id: string;
  sublevel: SublevelId;
  kind: "gate" | "mock-exam";
  modelledOn: ("goethe" | "telc")[];
  unlockAtHoursFraction: number;
  passRule: { minTotalPercent: number; minPerSkillPercent: number };
  rubrics: Rubric[];
  tasks: GateTask[];
}

/** curriculum/shared/partner-card.json: the German the weekly conversation card says to the partner. */
export interface PartnerCard {
  $schema?: string;
  teacherChecked: boolean;
  title: string;
  instruction: string;
  yourRole: string;
  otherRole: string;
  register: Record<"du" | "Sie", string>;
  otherTask: string;
  opening: string;
  facts: string;
}

/** A short exam-format task for the daily Write block. */
export interface WriteTask {
  id: string;
  theme: string;
  grammar: string[];
  format: string;
  instructions: string;
  instructionsGloss: Explanation;
  minWords: number;
  maxWords: number;
  minutes: number;
}

export interface Sublevel {
  $schema?: string;
  id: SublevelId;
  order: number;
  cefrLevel: CefrLevel;
  specVersion: number;
  status: "draft" | "validated";
  hoursBudget: number;
  summary?: Explanation;
  canDo: CanDo[];
  themes: Theme[];
  grammar: GrammarPoint[];
  vocabulary: VocabularyItem[];
  talkScenarios: TalkScenario[];
  gate: GateTest;
  writeTasks: WriteTask[];
  sources: Source[];
  gaps: string[];
}
