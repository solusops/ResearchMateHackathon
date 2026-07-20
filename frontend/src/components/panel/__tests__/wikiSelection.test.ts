import { describe, expect, it } from "vitest"
import { getLatestWikiSelection } from "../wikiSelection"

describe("getLatestWikiSelection", () => {
  it("keeps only the newest selection segment when the PDF reader has merged prior text", () => {
    expect(getLatestWikiSelection("Google Brain … DeepMind")).toBe("DeepMind")
    expect(getLatestWikiSelection("Alpha … Beta … Gamma")).toBe("Gamma")
  })

  it("leaves an ordinary selection unchanged", () => {
    expect(getLatestWikiSelection("Transformers")).toBe("Transformers")
    expect(getLatestWikiSelection("  sparse attention  ")).toBe("sparse attention")
  })
})
