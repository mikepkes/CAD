// The viewer's Plans page (?view=plans): the sheet in place of the 3D view, its units (US or metric) and its
// downloads as named buttons, the PDF first; the full-size pattern as a PDF of its sheets.
import { describe, it, expect, afterEach, vi } from "vitest";
vi.mock("../../src/ui/pdf", () => ({ sheetPdf: vi.fn(async () => new Blob(["%PDF"])), pagesPdf: vi.fn(async () => new Blob(["%PDF"])), saveBlob: vi.fn() }));
import { render, screen, fireEvent, act, waitFor } from "@testing-library/react";
import { pagesPdf, saveBlob } from "../../src/ui/pdf";
import { useStore } from "../../src/model/store";
import { PlansView } from "../../src/ui/PlansView";
import { cutListCsv, partSize } from "../../src/ui/DrawingActions";

const parts = [{ part: "Side piece", qty: 2, material: "Walnut", kind: "wood", thickness: 11.176, width: 19.05, length: 215.767 }, { part: "Filler", qty: 1, material: "Maple", kind: "wood", thickness: 3.175, width: 19.05, length: 41.275 }];
const real = { openDrawing: useStore.getState().openDrawing, drawingPattern: useStore.getState().drawingPattern };
afterEach(() => { act(() => useStore.setState({ drawing: null, drawingUnits: null, toast: null, ...real })); vi.clearAllMocks(); });

/** The page with a drawn sheet: opening it is stubbed (no kernel here) to put `units`' sheet in the store. */
function show(units: "mm" | "in" = "in") {
  const openDrawing = vi.fn(async () => { useStore.setState({ drawing: { svg: `<svg data-test="sheet-${useStore.getState().drawingUnits ?? units}"></svg>`, parts, title: "Wooden clip", units: useStore.getState().drawingUnits ?? units, designer: "Keith Olive" } }); });
  useStore.setState({ openDrawing });
  render(<PlansView title="Wooden clip" />);
  return openDrawing;
}

describe("the viewer's plans page", () => {
  it("draws the sheet on arrival, as a labelled image with the cut list as a table in its units", async () => {
    const open = show("in");
    await waitFor(() => expect(document.querySelector("[data-test=sheet-in]")).toBeTruthy());
    expect(open).toHaveBeenCalled();
    expect(screen.getByRole("main", { name: "Wooden clip: plans" })).toBeTruthy();
    expect(screen.getByText("Designed by Keith Olive")).toBeTruthy();
    expect(screen.getByRole("img", { name: /Shop drawing of Wooden clip.*inches/ })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "T × W × L (in)" })).toBeTruthy();
    expect(screen.getByText("1/8 × 3/4 × 1 5/8")).toBeTruthy();
  });

  it("switches between US and metric", async () => {
    show("in");
    await waitFor(() => expect(screen.getByRole("group", { name: "Drawing units" })).toBeTruthy());
    expect(screen.getByRole("button", { name: "US (in)" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Metric (mm)" }));
    expect(useStore.getState().drawingUnits).toBe("mm");
    await waitFor(() => expect(document.querySelector("[data-test=sheet-mm]")).toBeTruthy());
    expect(screen.getByRole("columnheader", { name: "T × W × L (mm)" })).toBeTruthy();
    expect(screen.getByText("3.2 × 19.1 × 41.3")).toBeTruthy();
  });

  it("offers the PDF first, by name, and says when it has saved", async () => {
    show("in");
    const group = await screen.findByRole("group", { name: "Download the drawing" });
    expect([...group.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Download PDF", "Full-size pattern (PDF)", "Full-size drawing (PDF)", "Download SVG", "Cut list (CSV)"]);
    fireEvent.click(screen.getByRole("button", { name: "Download PDF" }));
    await waitFor(() => expect(useStore.getState().toast).toEqual({ kind: "info", text: "Saved wooden-clip.pdf" }));
    expect(saveBlob).toHaveBeenCalledWith("wooden-clip.pdf", expect.any(Blob));
  });

  it("saves the full-size pattern on the units' paper (or the one picked), and says how many sheets", async () => {
    const page = { svg: "<svg/>", w: 279.4, h: 215.9, row: 0, col: 0 };
    const drawingPattern = vi.fn(async () => ({ paper: "letter", landscape: true, cols: 2, rows: 1, pageW: 279.4, pageH: 215.9, tileW: 259.4, tileH: 164.9, width: 304.8, height: 25.5, view: "front", pages: [page, { ...page, col: 1 }], reticles: [{ label: "A", sheets: [1, 2] }] }) as never);
    useStore.setState({ drawingPattern });
    show("in");
    const paper = await screen.findByRole("combobox", { name: "Paper for the full-size pattern" }) as HTMLSelectElement;
    expect(paper.value).toBe("letter"); // inches: US Letter
    fireEvent.click(screen.getByRole("button", { name: "Full-size pattern (PDF)" }));
    await waitFor(() => expect(saveBlob).toHaveBeenCalledWith("wooden-clip-full-size-letter.pdf", expect.any(Blob)));
    expect(drawingPattern).toHaveBeenCalledWith({ paper: "letter" });
    expect(vi.mocked(pagesPdf).mock.calls[0][0]).toHaveLength(2);
    expect(useStore.getState().toast?.text).toMatch(/2 sheets \(2 across, 1 down\) to join at the lettered marks/);
    // the whole drawing at full size, on the same paper
    fireEvent.click(screen.getByRole("button", { name: "Full-size drawing (PDF)" }));
    await waitFor(() => expect(saveBlob).toHaveBeenCalledWith("wooden-clip-full-size-drawing-letter.pdf", expect.any(Blob)));
    expect(drawingPattern).toHaveBeenLastCalledWith({ paper: "letter", whole: true });
    fireEvent.change(paper, { target: { value: "a4" } });
    fireEvent.click(screen.getByRole("button", { name: "Full-size pattern (PDF)" }));
    await waitFor(() => expect(drawingPattern).toHaveBeenLastCalledWith({ paper: "a4" }));
  });

  it("writes the cut list in the drawing's units", () => {
    expect(partSize(parts[0], "in")).toBe("0.44 × 3/4 × 8.495");
    expect(cutListCsv(parts, "in")).toBe("part,qty,material,thickness_in,width_in,length_in\nSide piece,2,Walnut,0.44,0.75,8.4948\nFiller,1,Maple,0.125,0.75,1.625\n");
    expect(cutListCsv(parts)).toBe("part,qty,material,thickness_mm,width_mm,length_mm\nSide piece,2,Walnut,11.2,19.1,215.8\nFiller,1,Maple,3.2,19.1,41.3\n");
  });
});
