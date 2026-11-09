import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { followSamePageAnchor } from "./samePageAnchor";

let followed: boolean | undefined;

function Body({ html }: { html: string }) {
  return (
    <div
      data-testid="body"
      onClick={(event) => {
        followed = followSamePageAnchor(event);
      }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

function scrolledIds(): string[] {
  return (vi.mocked(Element.prototype.scrollIntoView).mock.contexts as Element[]).map((element) => element.id);
}

describe("followSamePageAnchor", () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
    followed = undefined;
  });

  it("cancels the hash navigation and scrolls to the heading, also when the click lands inside the link", () => {
    const { container } = render(<Body html={'<a href="#target"><strong>go</strong></a><h2 id="target">T</h2>'} />);

    const notCanceled = fireEvent.click(container.querySelector("strong")!);

    expect(notCanceled).toBe(false);
    expect(followed).toBe(true);
    expect(scrolledIds()).toEqual(["target"]);
  });

  it("cancels the navigation but scrolls nowhere when no heading has that id", () => {
    const { container } = render(<Body html={'<a href="#missing">go</a><h2 id="target">T</h2>'} />);

    const notCanceled = fireEvent.click(container.querySelector("a")!);

    expect(notCanceled).toBe(false);
    expect(followed).toBe(true);
    expect(scrolledIds()).toEqual([]);
  });

  it("scrolls the copy of the heading inside the clicked body, not an earlier one elsewhere in the document", () => {
    const outside = document.createElement("h2");
    outside.id = "target";
    document.body.prepend(outside);
    const { container } = render(<Body html={'<a href="#target">go</a><h2 id="target">T</h2>'} />);

    fireEvent.click(container.querySelector("a")!);

    const scrolled = vi.mocked(Element.prototype.scrollIntoView).mock.contexts as Element[];
    expect(scrolled).toHaveLength(1);
    expect(scrolled[0]).not.toBe(outside);
    expect(container.contains(scrolled[0])).toBe(true);
    outside.remove();
  });

  it("leaves other clicks alone", () => {
    const { container } = render(<Body html={'<p>text</p><a href="https://example.com/x">out</a>'} />);

    const notCanceled = fireEvent.click(container.querySelector("p")!);

    expect(notCanceled).toBe(true);
    expect(followed).toBe(false);
    expect(scrolledIds()).toEqual([]);
  });
});
