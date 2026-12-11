import { describe, expect, it } from "vitest";
import { parseNumstat, parseStatusPorcelain, psQuote } from "./git";

describe("git parsers", () => {
  it("lê branch, ahead/behind e tipos de mudança", () => {
    const s = parseStatusPorcelain(
      [
        "## feature/x.y...origin/feature/x.y [ahead 2, behind 1]",
        " M src/app.ts",
        "A  src/novo.ts",
        " D velho.txt",
        "R  a.ts -> b.ts",
        "?? notas.md",
        "MM misto.ts",
      ].join("\n")
    );
    expect(s.branch).toBe("feature/x.y");
    expect([s.ahead, s.behind]).toEqual([2, 1]);
    expect(s.files.map((f) => [f.kind, f.path])).toEqual([
      ["M", "src/app.ts"],
      ["A", "src/novo.ts"],
      ["D", "velho.txt"],
      ["R", "b.ts"],
      ["?", "notas.md"],
      ["M", "misto.ts"],
    ]);
    expect(s.files[3].from).toBe("a.ts");
  });

  it("entende repositório sem commits e HEAD destacado", () => {
    expect(parseStatusPorcelain("## No commits yet on main\n").branch).toBe("main");
    expect(parseStatusPorcelain("## HEAD (no branch)\n").branch).toBe("HEAD destacado");
  });

  it("lê numstat com binários e renomeações", () => {
    const m = parseNumstat("3\t1\tsrc/app.ts\n-\t-\timg.png\n2\t0\tsrc/{a => b}/f.ts\n");
    expect(m.get("src/app.ts")).toEqual({ add: 3, del: 1, binary: false });
    expect(m.get("img.png")).toEqual({ add: null, del: null, binary: true });
    expect(m.get("src/b/f.ts")).toMatchObject({ add: 2 });
  });

  it("escapa aspas simples para o PowerShell", () => {
    expect(psQuote("C:\\it's here")).toBe("'C:\\it''s here'");
  });
});
