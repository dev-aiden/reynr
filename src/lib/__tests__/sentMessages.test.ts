import { expect, it } from "vitest";
import { beginsWithin, stillPending } from "../sentMessages";

const turn = (at: string, prompt: string) => ({ at, prompt });
const first = turn("1", "fix it");

it("shows a message until the record has it", () => {
  const sent = [{ text: "and the  tests", after: "1", waiting: true, at: 0 }];
  expect(stillPending(sent, [first])).toEqual(sent);
  expect(stillPending(sent, [first, turn("2", "something typed in the terminal")])).toEqual(sent);
  expect(stillPending(sent, [first, turn("2", "and the tests")])).toEqual([]);
});

it("does not take an older turn with the same words for it", () => {
  const sent = [{ text: "fix it", after: "1", waiting: true, at: 0 }];
  expect(stillPending(sent, [first])).toEqual(sent);
});

it("lets any new turn replace a message to a free agent", () => {
  expect(stillPending([{ text: "/review", after: "1", waiting: false, at: 0 }], [first, turn("2", "Review the code")])).toEqual([]);
});

it("knows a dropped file name again, whose Hangul the record writes another way", () => {
  const text = '"/Users/me/Desktop/스크린샷 1.png" 왜 이래?';
  const sent = [{ text: text.normalize("NFD"), after: "1", waiting: true, at: 0 }];
  expect(sent[0].text).not.toBe(text);
  expect(stillPending(sent, [first, turn("2", text)])).toEqual([]);
});

it("takes the messages before one that was taken up as taken up too", () => {
  const sent = ["written another way", "and the tests", "last"].map((text) => ({ text, after: "1", waiting: true, at: 0 }));
  expect(stillPending(sent, [first, turn("2", "Another way"), turn("3", "and the tests")])).toEqual([sent[2]]);
});

it("does not wait again for a command when the chat is opened later", () => {
  const m = (text: string, waiting = false) => ({ text, after: null, waiting, at: 1000 });
  expect(beginsWithin([m("/clear")], 1500)).toBe(2000);
  expect(beginsWithin([m("/clear")], 60_000)).toBe(0);
  expect(beginsWithin([m("Sort them")], 3000)).toBe(6000);
  expect(beginsWithin([m("and this", true)], 60_000)).toBe(8000);
});
