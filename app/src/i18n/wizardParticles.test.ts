import { describe, expect, it } from "vitest";
import koJson from "./ko.json";

// Korean particles whose form depends on the final consonant of the word before them.
// Consonant-independent ones (의, 에, 에는, 에서, 도, 만, 부터) are fine after a name.
const PARTICLE = "(?:\\(으\\)로|\\(이\\)가|\\(이\\)라는|이라는|라는|이에요|예요|으로|로|이|가|을|를|은|는|와|과)";
// A user-supplied name placeholder, optionally closed by a quote/bracket, glued to such a particle.
const NAME_THEN_PARTICLE = new RegExp(
  `\\{\\{(?:name|store|pc|query|storeName|pcName)\\}\\}['"’”)]*${PARTICLE}`,
);

function offenders(strings: Record<string, string>): string[] {
  return Object.entries(strings)
    .filter(([key]) => key.startsWith("RegWizard_") || key.startsWith("RegStatus_"))
    .filter(([, value]) => NAME_THEN_PARTICLE.test(value))
    .map(([key, value]) => `${key}: ${value}`);
}

describe("wizard copy keeps user names away from consonant-dependent particles", () => {
  it("flags a name glued to 이/가, 을/를, 은/는, (으)로, 라는 … but not 의/에/에서 or a spaced word", () => {
    expect(
      offenders({
        RegWizard_A: "{{store}} 매장에 {{pc}}라는 이름으로",
        RegWizard_B: "'{{name}}'은 그대로 남습니다",
        RegWizard_C: "{{pc}}(으)로 등록",
        RegStatus_D: "\"{{query}}\"를 찾았습니다",
        RegWizard_E: "{{name}}의 서버 오브제",
        RegWizard_F: "'{{name}}' 매장이 이미 있습니다",
        RegWizard_G: "매장: '{{store}}' · PC 이름: '{{pc}}'",
        Other_H: "{{name}}을",
      }),
    ).toEqual([
      "RegWizard_A: {{store}} 매장에 {{pc}}라는 이름으로",
      "RegWizard_B: '{{name}}'은 그대로 남습니다",
      "RegWizard_C: {{pc}}(으)로 등록",
      "RegStatus_D: \"{{query}}\"를 찾았습니다",
    ]);
  });

  it("ko.json has no RegWizard_/RegStatus_ string with such a particle right after a name", () => {
    expect(offenders(koJson as Record<string, string>)).toEqual([]);
  });
});
