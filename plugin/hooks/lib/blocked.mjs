// What stopped a picture, by the words of the reason, and what gets past it. The first that fits counts; `isOurs` is trouble the same prompt meets on the web too.
const WAYS = [
  { when: /ENOENT|EISDIR|EACCES|EPERM/, next: () => "Check the path of the picture to change, or of the file to save.", isOurs: true },
  { when: /safety|blocked|prohibited|policy|copyright/i, next: () => "The company refused this prompt. Reword it with the person.", isOurs: true },
  { when: /limit: 0\b|free tier|billing/i, next: () => "This key has no pictures without billing. The person can turn billing on for its project in Google AI Studio." },
  { when: /limit|quota/i, next: () => "Wait until the limit starts over, or pick another `image model` in empstack's sidebar." },
  { when: /API[ _]key|signed? ?in|log ?in|unauthorized/i, next: (company) => `The person can press Connect beside ${company} in empstack's sidebar.` },
  { when: /^Codex drew no picture/, next: () => "Codex has no image generation on the free ChatGPT plan; a paid plan has it." },
];
const wayPast = (reason) => WAYS.find(({ when }) => when.test(reason)) ?? { next: () => "Try again once. If it stops there again, pick another `image model` in empstack's sidebar." };

// The answer when nobody drew: each reason with the way past it, then the way that needs no API. `tries` are { company, id, reason }.
export function blocked(tries, prompt) {
  const lines = tries.map(({ company, id, reason }) => `${id} drew nothing: ${reason}\nNext: ${wayPast(reason).next(company)}`);
  const web = `Or the person makes it on the web, where free accounts get some pictures a day: they paste this into ChatGPT or Gemini and give you the file.\n\n${prompt}`;
  return ["No picture was made. Tell the person why, and their ways on.", ...lines, ...(tries.some(({ reason }) => wayPast(reason).isOurs) ? [] : [web])].join("\n\n");
}
