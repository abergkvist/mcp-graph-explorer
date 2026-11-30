import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onSecondClick } from "../src/second-click.ts";

const TYPES = ["pointerdown", "pointerup", "click"];
const event = (type: string, x: number, y: number) =>
  Object.assign(new Event(type, { cancelable: true }), { clientX: x, clientY: y });

describe("onSecondClick", () => {
  let target: EventTarget;
  let second: number;
  let passedOn: string[];
  const press = (x: number, y: number) => TYPES.forEach((type) => target.dispatchEvent(event(type, x, y)));
  beforeEach(() => {
    vi.useFakeTimers();
    target = new EventTarget();
    second = 0;
    passedOn = [];
    onSecondClick(target, { x: 100, y: 100 }, () => second++);
    for (const type of TYPES) target.addEventListener(type, () => passedOn.push(type));
    // The graph reports the first click on pointerup, so the browser's click is still to come.
    target.dispatchEvent(event("click", 100, 100));
  });
  afterEach(() => vi.useRealTimers());

  it("takes a quick second press at the same spot for itself, once", () => {
    vi.advanceTimersByTime(200);
    press(103, 98);
    expect([second, passedOn]).toEqual([1, ["click"]]);
    vi.advanceTimersByTime(1);
    press(103, 98);
    expect([second, passedOn]).toEqual([1, ["click", ...TYPES]]);
  });

  it("leaves a press elsewhere alone", () => {
    press(130, 100);
    expect([second, passedOn]).toEqual([0, ["click", ...TYPES]]);
  });

  it("leaves a late press alone", () => {
    vi.advanceTimersByTime(500);
    press(100, 100);
    expect([second, passedOn]).toEqual([0, ["click", ...TYPES]]);
  });
});
