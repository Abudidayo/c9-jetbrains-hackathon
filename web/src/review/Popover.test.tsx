import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { afterEach, expect, it, vi } from "vitest";
import { Popover } from "./Popover";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function Page({ children, keepWith }: { children: ReactNode; keepWith?: string }) {
  const opener = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button">Before</button>
      <button ref={opener} type="button" aria-expanded={open} onClick={() => setOpen(!open)}>Open</button>
      <button type="button">After</button>
      {open && (
        <Popover anchor={opener} label="Choices" keepWith={keepWith} close={(refocus) => {
          setOpen(false);
          if (refocus) opener.current?.focus();
        }}>{children}</Popover>
      )}
    </>
  );
}

const choices = (
  <>
    <button type="button">First</button>
    <label><input type="radio" name="pick" defaultChecked /> One</label>
    <label><input type="radio" name="pick" /> Two</label>
    <label><input type="radio" name="pick" /> Three</label>
    <button type="button">Last</button>
  </>
);

it("takes the focus when it opens, and gives it back to its button on Esc", async () => {
  const user = userEvent.setup();
  render(<Page>{choices}</Page>);
  await user.click(screen.getByRole("button", { name: "Open" }));
  expect(screen.getByRole("dialog", { name: "Choices" })).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Open" })).toHaveFocus();
});

it("leaves out what is in a closed section, and stops at the line that opens it", async () => {
  const user = userEvent.setup();
  render(<Page><button type="button">First</button><details><summary>More</summary><button type="button">Inside</button></details></Page>);
  await user.click(screen.getByRole("button", { name: "Open" }));
  screen.getByText("More").focus();
  fireEvent.keyDown(screen.getByText("More"), { key: "Tab" });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Open" }));
  screen.getByRole("group").setAttribute("open", "");
  screen.getByText("More").focus();
  fireEvent.keyDown(screen.getByText("More"), { key: "Tab" });
  expect(screen.getByRole("dialog")).toBeInTheDocument();
});

it("goes on from its button after its last stop, counting a group of radio buttons once", async () => {
  const user = userEvent.setup();
  render(<Page>{choices}</Page>);
  await user.click(screen.getByRole("button", { name: "Open" }));
  await user.tab();
  expect(screen.getByRole("button", { name: "First" })).toHaveFocus();
  await user.tab();
  expect(screen.getByRole("radio", { name: "One" })).toHaveFocus();
  // Two in the group is not a stop of its own: Tab from it goes to Last, still inside.
  screen.getByRole("radio", { name: "Two" }).focus();
  await user.tab();
  expect(screen.getByRole("button", { name: "Last" })).toHaveFocus();
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  await user.tab();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "After" })).toHaveFocus();
});

it("goes back to its button with Shift+Tab from its start, and closes on a click outside", async () => {
  const user = userEvent.setup();
  render(<Page>{choices}</Page>);
  await user.click(screen.getByRole("button", { name: "Open" }));
  await user.tab();
  await user.tab({ shift: true });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Open" })).toHaveFocus();

  await user.click(screen.getByRole("button", { name: "Open" }));
  fireEvent.pointerDown(screen.getByRole("button", { name: "Before" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("treats a group of radio buttons at either end as one stop, as a list of rounds is", async () => {
  const user = userEvent.setup();
  render(<Page>
    <label><input type="radio" name="round" /> Round 1</label>
    <label><input type="radio" name="round" defaultChecked /> Round 2</label>
    <label><input type="radio" name="round" /> Round 3</label>
  </Page>);
  await user.click(screen.getByRole("button", { name: "Open" }));
  screen.getByRole("radio", { name: "Round 2" }).focus();
  await user.tab({ shift: true });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Open" })).toHaveFocus();

  await user.click(screen.getByRole("button", { name: "Open" }));
  screen.getByRole("radio", { name: "Round 2" }).focus();
  await user.tab();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "After" })).toHaveFocus();
});

it("stays open for a click or Esc in what belongs with it", async () => {
  const user = userEvent.setup();
  render(<><Page keepWith=".card">{choices}</Page><div className="card" tabIndex={-1}>Card</div></>);
  await user.click(screen.getByRole("button", { name: "Open" }));
  fireEvent.pointerDown(screen.getByText("Card"));
  screen.getByText("Card").focus();
  await user.keyboard("{Escape}");
  expect(screen.getByRole("dialog", { name: "Choices" })).toBeInTheDocument();
});

it("is above its button on the first frame, when what fills it comes a moment after it opens", async () => {
  // As the map key does: something elsewhere on the page puts its lines into the pop-up once the pop-up is there.
  function Filled() {
    const opener = useRef<HTMLButtonElement>(null);
    const [open, setOpen] = useState(false);
    const [list, setList] = useState<HTMLUListElement | null>(null);
    return (
      <>
        <button ref={opener} type="button" onClick={() => setOpen(true)}>Open</button>
        {open && <Popover anchor={opener} label="Choices" close={() => setOpen(false)}><ul ref={setList} /></Popover>}
        {list && createPortal(<><li>One</li><li>Two</li><li>Three</li></>, list)}
      </>
    );
  }
  // Each line is 20 px high, and the button's top is 500 px down. The browser's own check of sizes, before it draws
  // the next frame, hasn't come yet.
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.matches("[role=dialog]")) return new DOMRect(0, 0, 200, 20 * this.querySelectorAll("li").length);
    return this.matches("button") ? new DOMRect(0, 500, 40, 40) : new DOMRect();
  });
  render(<Filled />);
  fireEvent.click(screen.getByRole("button", { name: "Open" }));
  await act(async () => {});
  // 500 less the 8 px gap and its 60 px.
  expect(screen.getByRole("dialog", { name: "Choices" })).toHaveStyle({ top: "432px" });
});
