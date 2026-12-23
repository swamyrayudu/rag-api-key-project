import { parseEnv } from "../config/env.ts";
import { createGemini } from "../container.ts";

// Uses the real Gemini API: two small requests from your free quota.
const env = parseEnv(process.env);
const gemini = createGemini(env);

const passages = [
  "The laptop warranty lasts 24 months and covers parts and labour.",
  "Our office kitchen is cleaned every Friday afternoon.",
];
const documents = await gemini.embedDocuments(passages);
const [question] = await gemini.embedQueries(["How long is the guarantee on the laptop?"]);
const similarity = documents.map((d) => d.reduce((sum, v, i) => sum + v * question![i]!, 0));
console.log(`${env.GEMINI_EMBEDDING_MODEL}: ${question!.length} numbers per text`);
console.log(`  relevant passage:   ${similarity[0]!.toFixed(3)}`);
console.log(`  irrelevant passage: ${similarity[1]!.toFixed(3)}`);
console.log(`  RETRIEVAL_MIN_SIMILARITY=${env.RETRIEVAL_MIN_SIMILARITY} should lie between these two`);

const answer = await gemini.generate({
  system: "Answer only from the passage.",
  history: [],
  prompt: `Passage: ${passages[0]}\n\nQuestion: How long is the guarantee?`,
});
console.log(`Answer (${env.GEMINI_LLM_MODEL}, or ${env.GEMINI_LLM_FALLBACK_MODEL} if that one is busy): ${answer}`);
