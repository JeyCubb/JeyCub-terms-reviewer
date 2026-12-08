# Question Authoring Guidelines

## Group Related Choices (`extraDistractors`)
When creating multiple-choice questions (especially diagram/component identification and definition-of-terms questions):

1. **Always group distractors by category / similar terminology** so every option looks plausible and tests real understanding rather than elimination by category or visual shape.
   - Example (Diagram Parts):
     - **Valves** only compete against other **Valves** (e.g., `Drain Valve`, `Suction Valve`, `Pressure Relief Valve`, `Directional Control Valve (DCV)`, `Safety Valve`, `Check Valve / Non-Return Valve (NRV)`, `Charging Valve`, `Supply Valve`, `Pressure Reducing Valve (PRV)`).
     - **Gauges** only compete against other **Gauges** (e.g., `Suction Pressure Gauge`, `Delivery Pressure Gauge`, `Air Pressure Gauge`, `Differential Pressure Gauge`).
     - **Filters & Coolers**, **Tanks & Manifolds**, **Machines & Actuators**, and **Tank Fittings** each stay within their own semantic group.
   - Example (Terms):
     - Group all related terms from the same lecture/topic into `extraDistractors` so the 4 displayed choices are sampled from the full set of closely related terms.

2. **Format for `extraDistractors` in `questions.js`**:
   - Put the **correct answer** at `options[0]` and set `"answer": 0`.
   - Put 3 same-category distractors in `options[1..3]`, and all remaining same-category distractors in `"extraDistractors": [...]`.
   - Avoid duplicate strings across `options` and `extraDistractors`.

## Avoid Giveaway Words in Prompts
- Never include distinctive words from the correct choice inside the question text (e.g., don't write `"IBM"` in the question when the answer is `"IBM System/360"`). Replace leaked words with `_____` or neutral wording (`institution`, `organization`) so the quizzer must read and understand the whole question.
