// What a user does in the window, against the fake backend: each step lands
// on the right view, asks the backend for the right thing and draws the
// right photos (and keeps doing so as the window gets faster).
import { emit } from "@tauri-apps/api/event";
import { act } from "react";
import { describe, expect, test } from "vitest";
import { editedVersions } from "../components/EditMark";
import { ALL, type FakeBackend, fakeBackend, photosOf, SEARCH } from "./backend";
import {
  backButton,
  byText,
  choose,
  click,
  doubleClick,
  dragAndDrop,
  gridIds,
  gridStack,
  key,
  renderApp,
  scroller,
  searchBox,
  sidebarItem,
  sortSelect,
  subtitle,
  tile,
  title,
  type,
  viewer,
  wait,
} from "./ui";

/** Someone in People, and a face in a check finding. */
const checkPerson = (id: number, name: string, cover: number) => ({
  id,
  name,
  faces: 1,
  photos: 1,
  cover,
  ignored: false,
  isNew: false,
  newPhotos: 0,
});
const checkFace = (faceId: number, photoId: number, similarity: number) => ({ faceId, photoId, similarity, byHand: false });

const banner = (host: HTMLElement) =>
  [...host.querySelectorAll(".main > .banner")].map((b) => b.textContent?.trim() ?? "").find((t) => t.startsWith("Showing"));

describe("word search", () => {
  test("clear matches first, then the possible ones, and clearing it brings the photos back", async () => {
    const be = fakeBackend();
    const host = await renderApp();

    await type(searchBox(host), "beach");
    await wait(300); // still typing: nothing asked yet
    expect(be.calls.some((c) => c.cmd === "search_photos")).toBe(false);
    await wait(300);
    expect(be.calls.filter((c) => c.cmd === "search_photos").map((c) => c.args.query)).toEqual(["beach"]);
    expect(gridIds(host)).toEqual(SEARCH.ids.slice(0, SEARCH.clear));
    expect(subtitle(host)).toBe("2 matches");
    expect(banner(host)).toMatch(/^Showing the 2 clear matches\./);
    expect(sortSelect(host).disabled).toBe(true);

    await click(byText(host, ".banner button", "Show 3 more possible matches"));
    expect(gridIds(host)).toEqual(SEARCH.ids);
    expect(banner(host)).toMatch(/^Showing 2 clear and 3 possible matches, best first\./);
    await click(byText(host, ".banner button", "Clear matches only"));
    expect(gridIds(host)).toEqual(SEARCH.ids.slice(0, SEARCH.clear));

    await click(host.querySelector('[aria-label="Clear search"]')!);
    await wait(600);
    expect(gridIds(host)).toEqual(ALL);
    expect(subtitle(host)).toBe("12 photos");
    expect(banner(host)).toBeUndefined();
    expect(sortSelect(host).disabled).toBe(false);
  });
});

describe("sort order", () => {
  test("newest first asks the backend for that order and shows it", async () => {
    const be = fakeBackend();
    const host = await renderApp();
    await choose(sortSelect(host), "newest");
    await wait(100);
    expect(be.calls.filter((c) => c.cmd === "list_photos").at(-1)!.args.sort).toBe("newest");
    expect(gridIds(host)).toEqual([...ALL].reverse());
    await choose(sortSelect(host), "oldest");
    await wait(100);
    expect(gridIds(host)).toEqual(ALL);
  });
});

describe("turning photos", () => {
  const turnsAsked = (be: ReturnType<typeof fakeBackend>, cmd = "turn_photos") =>
    be.calls.filter((c) => c.cmd === cmd).map((c) => c.args);

  test("R turns the selected photos right, Shift+R left, and they're drawn again turned", async () => {
    const be = fakeBackend();
    const host = await renderApp();
    await click(tile(host, 201));
    await click(tile(host, 202), { ctrlKey: true });
    await key(scroller(host), "r");
    await wait(100);
    expect(turnsAsked(be)).toEqual([{ ids: [201, 202], by: 1 }]);
    // A new revision: the grid asks for the new thumbnails.
    expect(tile(host, 201).querySelector("img")!.src).toContain("/thumb/201?r=2");
    expect(tile(host, 203).querySelector("img")!.src).toContain("/thumb/203?r=1");
    expect(host.querySelector(".statusbar")?.textContent ?? "").toMatch(/Turned 2 photos a quarter turn right/);
    await key(scroller(host), "R", { shiftKey: true });
    await wait(100);
    expect(turnsAsked(be).at(-1)).toEqual({ ids: [201, 202], by: -1 });
    expect(be.turns.get(201)).toBe(0);
  });

  test("Turn in the selection bar turns the selected photos; on the photo in the viewer, that photo", async () => {
    const be = fakeBackend();
    const host = await renderApp();
    await click(tile(host, 201));
    await click(host.querySelector('.selection-bar .turn-control [aria-label="Turn left"]')!);
    await wait(100);
    expect(turnsAsked(be)).toEqual([{ ids: [201], by: -1 }]);

    await doubleClick(tile(host, 202));
    await wait(50);
    // On the photo, not among the photo's details.
    expect(host.querySelector(".viewer-info .turn-control, .viewer-info [aria-label='Turn right']")).toBeNull();
    await click(host.querySelector('.viewer-stage .turn-control [aria-label="Turn right"]')!);
    await wait(100);
    expect(turnsAsked(be).at(-1)).toEqual({ ids: [202], by: 1 });
    expect(viewer(host)).not.toBeNull(); // a click on the control doesn't close the viewer
  });

  test("resting on Turn shows the selected photos turned that way before the click; Undo turns them back", async () => {
    const be = fakeBackend();
    const host = await renderApp();
    await click(tile(host, 201));
    const right = host.querySelector('.selection-bar .turn-control [aria-label="Turn right"]')!;
    const img = (id: number) => tile(host, id).querySelector("img")!;
    // Landing on it (or a window opening under the pointer) shows nothing...
    await act(async () => {
      right.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, relatedTarget: document.body, clientX: 5, clientY: 5 }));
    });
    await wait(400);
    expect(img(201).style.transform).toBe("");
    // ...moving onto it and resting there does.
    await act(async () => {
      right.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 7, clientY: 6 }));
    });
    await wait(100);
    expect(img(201).style.transform).toBe("");
    await wait(300);
    expect(img(201).style.transform).toContain("rotate(90deg)");
    expect(img(202).style.transform).toBe(""); // not selected
    await act(async () => {
      right.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body }));
    });
    expect(img(201).style.transform).toBe("");

    await click(right);
    await wait(100);
    expect(turnsAsked(be)).toEqual([{ ids: [201], by: 1 }]);
    await click(byText(host, ".statusbar button", "Undo"));
    await wait(100);
    expect(turnsAsked(be).at(-1)).toEqual({ ids: [201], by: -1 });
    expect(be.turns.get(201)).toBe(0);
  });

  test("Sideways in the viewer: each photo as Shoebox would turn it, Turn it or Leave it, then the next", async () => {
    const be = fakeBackend();
    be.sideways.set(102, 1);
    be.sideways.set(203, 3);
    const host = await renderApp();
    await click(sidebarItem(host, "Sideways"));
    await wait(100);
    await doubleClick(tile(host, 102));
    await wait(50);
    const shownAs = () => host.querySelector(".viewer-stage .view-switch button.on")?.textContent ?? "";
    const answer = (text: string) => byText(host, ".turn-decision button", text);
    const film = () => [...host.querySelectorAll<HTMLImageElement>(".filmstrip .film img")].map((i) => i.style.transform);
    const photo = () => host.querySelector<HTMLElement>(".viewer-turn")!.style.transform;
    expect(shownAs()).toBe("Turned");
    expect(film()).toEqual(["translate(-50%, -50%) rotate(90deg)", "translate(-50%, -50%) rotate(270deg)"]);
    // V: as they are, then back; the grid follows.
    await key(document.body, "v");
    await wait(20);
    expect(shownAs()).toBe("Unturned");
    expect(film()).toEqual(["", ""]);
    expect(photo()).toBe("");
    await key(document.body, "v");
    await wait(20);
    expect(shownAs()).toBe("Turned");
    await click(answer("Turn it right"));
    await wait(100);
    expect(turnsAsked(be, "sideways_accept")).toEqual([{ ids: [102] }]);
    // On to the next one.
    expect(host.querySelector(".viewer-info h2")!.textContent).toBe("IMG_203.jpg");
    expect(byText(host, ".turn-decision button", "Turn it left")).toBeTruthy();
    await click(answer("Leave it as it is"));
    await wait(100);
    expect(turnsAsked(be, "sideways_leave")).toEqual([{ ids: [203] }]);
    expect(viewer(host)).toBeNull(); // that was the last one
  });

  test("several picked in the filmstrip turn together; closing keeps them selected", async () => {
    const be = fakeBackend();
    const host = await renderApp();
    await doubleClick(tile(host, 201));
    await wait(50);
    const films = () => [...host.querySelectorAll<HTMLElement>(".filmstrip .film")];
    const at = (id: number) => ALL.indexOf(id);
    // Shift+click: up to there; Ctrl+click: one more; Shift+arrow: one further.
    await click(films()[at(203)], { shiftKey: true });
    await click(films()[at(301)], { ctrlKey: true });
    expect(host.querySelector(".viewer-top")!.textContent).toMatch(/4 selected/);
    await key(document.body, "ArrowRight", { shiftKey: true });
    expect(host.querySelector(".viewer-top")!.textContent).toMatch(/2 selected/); // a range from 301
    await click(films()[at(201)], { shiftKey: true });
    expect(host.querySelector(".viewer-top")!.textContent).toMatch(/5 selected/);
    await key(document.body, "r");
    await wait(100);
    expect(turnsAsked(be)).toEqual([{ ids: [201, 202, 203, 204, 301], by: 1 }]);
    // Escape: first the selection, then the viewer.
    await key(document.body, "Escape");
    expect(host.querySelector(".viewer-top")!.textContent).not.toMatch(/selected/);
    expect(viewer(host)).not.toBeNull();
    await key(document.body, "Escape");
    await wait(20);
    expect(viewer(host)).toBeNull();
  });

  test("closing the viewer keeps the photos picked in its filmstrip selected", async () => {
    fakeBackend();
    const host = await renderApp();
    await doubleClick(tile(host, 201));
    await wait(50);
    const films = [...host.querySelectorAll<HTMLElement>(".filmstrip .film")];
    await click(films[ALL.indexOf(203)], { shiftKey: true });
    await click(host.querySelector("[aria-label='Close']")!);
    await wait(50);
    expect(viewer(host)).toBeNull();
    expect([201, 202, 203, 204].map((id) => tile(host, id).classList.contains("is-selected"))).toEqual([true, true, true, false]);
  });

  test("everywhere else the viewer shows the photo as it is", async () => {
    const be = fakeBackend();
    be.sideways.set(102, 1);
    const host = await renderApp();
    await doubleClick(tile(host, 102));
    await wait(50);
    expect(host.querySelector(".viewer-preview")).toBeNull();
    expect(host.querySelector(".turn-decision")).toBeNull();
    expect(host.querySelector<HTMLElement>(".viewer-turn")!.style.transform).toBe("");
    // Its suggestion is offered in words, with the direction.
    expect(byText(host, ".viewer-info .turn-note .link", "Turn it right")).toBeTruthy();
  });

  test("Sideways shows each photo turned the way Shoebox suggests: leave the wrong ones, turn the rest", async () => {
    const be = fakeBackend();
    be.sideways.set(102, 1);
    be.sideways.set(203, 3);
    const host = await renderApp();
    await click(sidebarItem(host, "Sideways"));
    await wait(100);
    expect(title(host)).toBe("Sideways");
    expect(gridIds(host)).toEqual([102, 203]);
    const shown = (id: number) => tile(host, id).querySelector("img")!;
    expect(shown(102).classList).toContain("turned");
    expect(shown(102).style.transform).toContain("rotate(90deg)");
    expect(shown(203).style.transform).toContain("rotate(270deg)");
    // R doesn't turn here: the thumbnails show the suggestion, not the photo.
    await click(tile(host, 203));
    await key(scroller(host), "r");
    await wait(50);
    expect(turnsAsked(be)).toEqual([]);

    await click(byText(host, ".selection-bar button", "Leave it as it is"));
    await wait(100);
    expect(turnsAsked(be, "sideways_leave")).toEqual([{ ids: [203] }]);
    expect(gridIds(host)).toEqual([102]);
    await click(byText(host, ".banner button", "Turn it as suggested"));
    await wait(100);
    expect(turnsAsked(be, "sideways_accept")).toEqual([{ ids: [102] }]);
    expect(be.turns.get(102)).toBe(1);
    expect(gridIds(host)).toEqual([]);
    // Emptied, Sideways stays listed while it is on screen, and goes once People opens over it.
    const sideways = () => [...host.querySelectorAll(".sidebar-scroll .nav-item")].filter((e) => /^Sideways/.test(e.textContent ?? ""));
    expect(sideways()).toHaveLength(1);
    await click(sidebarItem(host, "People"));
    await wait(100);
    expect(sideways()).toHaveLength(0);
  });
});

describe("selection bar", () => {
  test("selecting photos changes nothing above the grid; what applies to them floats in the selection bar", async () => {
    fakeBackend();
    const host = await renderApp();
    await click(sidebarItem(host, "People"));
    await click(host.querySelector(".person-face")!);
    await wait(100);
    expect(title(host)).toBe("Ana");
    const above = () => [...host.querySelectorAll(".toolbar, .viewbar")].map((e) => e.innerHTML).join("");
    const before = above();
    expect(host.querySelector(".selection-bar")).toBeNull();

    await click(tile(host, 101));
    await click(tile(host, 201), { ctrlKey: true });
    await wait(100);
    expect(above()).toBe(before);
    const bar = host.querySelector(".selection-bar")!;
    expect(bar.querySelector(".selection-count")!.textContent).toBe("2 selected");
    const names = [...bar.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent?.trim());
    expect(names).toEqual(["Clear selection", "Tag…", "Move to…", "Fix dates…", "Turn left", "Turn right", "Not Ana…"]);

    await click(bar.querySelector('[aria-label="Clear selection"]')!);
    expect(host.querySelector(".selection-bar")).toBeNull();
    expect(tile(host, 101).classList).not.toContain("is-selected");
    expect(above()).toBe(before);
  });
});

describe("moving photos", () => {
  const asked = (be: FakeBackend, cmd: string) => be.calls.filter((c) => c.cmd === cmd).map((c) => c.args);
  const status = (host: HTMLElement) => host.querySelector(".statusbar .status-left")?.textContent;
  const source = (host: HTMLElement, name: string) => byText(host, ".sidebar-scroll [data-nav]", new RegExp(`^${name}`));

  test("Move to… picks a folder and moves the selected photos at once; Undo puts them back", async () => {
    const be = fakeBackend();
    const host = await renderApp();
    await click(sidebarItem(host, "Slow"));
    await wait(100);
    await click(tile(host, 101));
    await click(tile(host, 102), { ctrlKey: true });
    await click(byText(host, ".selection-bar button", "Move to…"));
    const dialog = host.querySelector<HTMLElement>(".move-modal")!;
    expect(dialog.querySelector("h2")!.textContent).toBe("Move 2 photos");
    // The folder they are shown from is there, but they can't go to it.
    expect(byText(dialog, ".move-row", /^Slow/).classList).toContain("off");

    await click(byText(dialog, ".move-row", /^Fast/));
    await click(byText(dialog, ".modal-foot button", "Move here"));
    await wait(100);
    expect(host.querySelector(".move-modal")).toBeNull();
    const ask = { photoIds: [101, 102], fromVolumeId: 1, fromRel: "Slow", toVolumeId: 1, toRel: "Fast", numberClashes: false };
    expect(asked(be, "plan_photo_move")).toEqual([{ ask }]);
    expect(asked(be, "move_photos")).toEqual([{ ask, token: JSON.stringify(ask) }]);
    expect(gridIds(host)).toEqual([103, 104]);
    expect(status(host)).toBe("Moved 2 photos to “Fast”.");

    await click(byText(host, ".statusbar button", "Undo"));
    await wait(100);
    expect(asked(be, "move_photos_back")).toHaveLength(1);
    expect([be.rootOf(101), be.rootOf(102)]).toEqual([10, 10]);
    expect(gridIds(host)).toEqual(photosOf(10));
    expect(status(host)).toBe("The 2 photos are back where they were.");

    // M does the same for the photo under the cursor; the folder chosen last comes first.
    await click(tile(host, 103));
    await key(scroller(host), "m");
    const again = host.querySelector<HTMLElement>(".move-modal")!;
    expect(again.querySelector("h2")!.textContent).toBe("Move 1 photo");
    expect(again.querySelector(".move-heading")!.textContent).toBe("Recent");
    expect(again.querySelector(".move-row")!.textContent).toMatch(/^Fast/);
  });

  test("photos dropped on a folder move at once; a name taken there is asked about first, and nothing is replaced", async () => {
    const be = fakeBackend();
    const host = await renderApp();
    await click(sidebarItem(host, "Slow"));
    await wait(100);
    await dragAndDrop(tile(host, 104), source(host, "Trip"));
    await wait(100);
    expect(host.querySelector(".move-modal")).toBeNull();
    expect(asked(be, "move_photos").map((a) => (a.ask as { photoIds: number[] }).photoIds)).toEqual([[104]]);
    expect(be.rootOf(104)).toBe(30);
    expect(gridIds(host)).toEqual([101, 102, 103]);

    // The selection goes along when one of it is dragged; IMG_102 meets a file of its name in Fast.
    be.nameTakenIn.set("Fast", new Set([102]));
    await click(tile(host, 101));
    await click(tile(host, 102), { ctrlKey: true });
    await dragAndDrop(tile(host, 102), source(host, "Fast"));
    await wait(100);
    const dialog = host.querySelector<HTMLElement>(".move-modal")!;
    expect(dialog.querySelector("h2")!.textContent).toBe("Move 2 photos to “Fast”");
    expect(dialog.querySelector(".move-summary b")!.textContent).toBe("1 photo · 1 file · 1.9 MB");
    expect(dialog.textContent).toMatch(/IMG_102\.JPG stays where it is: “Fast” already has a file of that name\. Nothing is ever replaced\./);
    expect(asked(be, "move_photos")).toHaveLength(1); // nothing moved yet

    await click(dialog.querySelector<HTMLInputElement>(".move-check input")!);
    await wait(100);
    expect(asked(be, "plan_photo_move").at(-1)).toMatchObject({ ask: { photoIds: [101, 102], numberClashes: true } });
    expect(dialog.textContent).toMatch(/1 file gets a number to keep both: IMG_102 \(2\)\.JPG/);
    expect(dialog.querySelector<HTMLInputElement>(".move-check input")!.checked).toBe(true); // and can be unticked
    await click(byText(dialog, ".modal-foot button", "Move 2 photos"));
    await wait(100);
    expect(host.querySelector(".move-modal")).toBeNull();
    expect(asked(be, "move_photos").at(-1)).toMatchObject({ ask: { photoIds: [101, 102], toRel: "Fast", numberClashes: true } });
    expect(status(host)).toBe("Moved 2 photos to “Fast”. 1 file was numbered to keep both.");
    expect(gridIds(host)).toEqual([103]);
  });

  test("a photo's look files are said to go along, and are no photos", async () => {
    const be = fakeBackend();
    be.nameTakenIn.set("Fast", new Set([102]));
    be.looksOf.set(101, 2);
    const host = await renderApp();
    await click(sidebarItem(host, "Slow"));
    await wait(100);
    await click(tile(host, 101));
    await click(tile(host, 102), { ctrlKey: true });
    await dragAndDrop(tile(host, 102), source(host, "Fast"));
    await wait(100);
    const dialog = host.querySelector<HTMLElement>(".move-modal")!;
    expect(dialog.querySelector(".move-summary b")!.textContent).toBe("1 photo · 3 files · 5.7 MB");
    expect(dialog.textContent).toMatch(/With 2 look files, which go along\./);
  });
});

describe("fixing dates", () => {
  const asked = (be: ReturnType<typeof fakeBackend>, cmd: string) => be.calls.filter((c) => c.cmd === cmd).map((c) => c.args);

  test("Fix dates in the selection bar moves the selected photos' dates; Undo in the status bar puts them back", async () => {
    const be = fakeBackend();
    const host = await renderApp();
    await click(tile(host, 201));
    await click(tile(host, 202), { ctrlKey: true });
    await click(byText(host, ".selection-bar button", "Fix dates…"));
    await wait(50);
    const dialog = host.querySelector<HTMLElement>(".fix-dates-modal")!;
    expect(asked(be, "dates_of").map((a) => [...(a.ids as number[])].sort())).toEqual([[201, 202]]);
    // Two days and an hour later.
    await click(dialog.querySelectorAll('input[type="radio"]')[1]);
    await type(dialog.querySelector<HTMLInputElement>('[aria-label="Days"]')!, "2");
    await type(dialog.querySelector<HTMLInputElement>('[aria-label="Hours"]')!, "1");
    expect(dialog.querySelector(".fix-dates-preview")!.textContent).toMatch(/→/);
    await click(byText(dialog, ".modal-foot button", /^Move/));
    await wait(100);
    expect(host.querySelector(".fix-dates-modal")).toBeNull();
    expect(asked(be, "change_dates").map((a) => a.how)).toEqual([{ kind: "by", seconds: 2 * 86_400 + 3600 }]);
    expect(be.shifts.get(201)).toBe(2 * 86_400 + 3600);
    expect(host.querySelector(".statusbar .status-left")?.textContent).toMatch(/^Moved 2 photos 2 days 1 h later/);

    await click(byText(host, ".statusbar button", "Undo"));
    await wait(100);
    expect(asked(be, "undo_dates")).toHaveLength(1);
    expect(be.shifts.get(201)).toBe(0);
    expect(host.querySelector(".statusbar .status-left")?.textContent).toBe("The photos' dates are as before.");
  });

  test("Check dates from a folder's menu: a card moves a camera's photos to the folder's date, with Undo, or leaves them as is", async () => {
    const be = fakeBackend();
    const host = await renderApp();
    const source = byText(host, ".sidebar-scroll [data-nav]", /Trip/);
    await act(async () => {
      source.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 20, clientY: 20 }));
    });
    await click(byText(host, ".folder-menu button", "Check dates…"));
    await wait(50);
    const dialog = host.querySelector<HTMLElement>(".dates-modal")!;
    expect(asked(be, "check_dates")).toEqual([{ volumeId: 1, relPath: "Trip", all: true }]);
    expect(dialog.querySelector("h2")!.textContent).toBe("Check dates in Trip");
    const card = dialog.querySelector<HTMLElement>(".check-card")!;
    expect(card.querySelector("strong")!.textContent).toBe("EOS 30D · 4 photos");
    expect(card.textContent).toMatch(/5 days before the folder's date/);

    await click(byText(card, "button", /^Move to /));
    await wait(100);
    expect(asked(be, "change_dates")).toEqual([{ ids: photosOf(30), how: { kind: "to", date: "2026-01-06" } }]);
    expect(card.querySelector(".check-card-foot")!.textContent).toMatch(/^Moved 4 photos/);
    await click(byText(card, "button", "Undo"));
    await wait(100);
    expect(photosOf(30).map((id) => be.shifts.get(id))).toEqual([0, 0, 0, 0]);

    await click(byText(card, "button", "Leave as is"));
    await wait(100);
    expect(asked(be, "leave_dates")).toHaveLength(1);
    expect(card.querySelector(".check-card-foot")!.textContent).toMatch(/^Left as is/);
  });
});

describe("marking for deletion", () => {
  test("Delete marks the selected photo at once, then the totals are reloaded; Delete again unmarks it", async () => {
    const be = fakeBackend();
    const host = await renderApp();
    be.delay("mark_photos", 200);

    await click(tile(host, 201));
    expect(tile(host, 201).classList).toContain("is-selected");
    // (Selecting a photo also fetches its details for the status bar.)
    const changes = (from: number) =>
      be.calls.slice(from).filter((c) => c.cmd !== "get_photo").map((c) => [c.cmd, c.args]);
    let from = be.calls.length;
    await key(scroller(host), "Delete");
    expect(tile(host, 201).classList).toContain("is-marked"); // before the backend answers
    await wait(100);
    expect(changes(from).map(([c]) => c)).toEqual(["mark_photos"]); // totals wait for the change
    await wait(200);
    expect(changes(from)).toEqual([
      ["mark_photos", { ids: [201], marked: true }],
      ["get_overview", {}],
    ]);
    expect(be.marked).toEqual(new Set([201]));
    expect(sidebarItem(host, "Marked for deletion").textContent).toMatch(/1$/);

    from = be.calls.length;
    await key(scroller(host), "Delete");
    expect(tile(host, 201).classList).not.toContain("is-marked");
    await wait(300);
    expect(changes(from)).toEqual([
      ["mark_photos", { ids: [201], marked: false }],
      ["get_overview", {}],
    ]);
    expect(be.marked.size).toBe(0);
  });

  test("Delete marked files lists a photo's look files as look files, not as its edits", async () => {
    const be = fakeBackend();
    be.marked.add(201);
    be.filesToDelete([
      ["D:\\Fast\\IMG_201.JPG", "photo"],
      ["D:\\Fast\\IMG_201.JPG.agdata", "edits"],
      ["D:\\Fast\\IMG_201.JPG.warm.lut.png", "look"],
      ["D:\\Fast\\IMG_201.JPG.cool.lut.png", "look"],
    ]);
    const host = await renderApp();
    await click(sidebarItem(host, "Marked for deletion"));
    await wait(100);
    await click(byText(host, ".banner button", /Delete marked files/));
    await wait(100);
    const dialog = host.querySelector<HTMLElement>(".delete-modal")!;
    expect(dialog.querySelector(".note")!.textContent).toBe("Includes 1 Argentum edit file and 2 look files.");
    const rows = [...dialog.querySelectorAll(".del-files li > .muted")].map((r) => r.textContent);
    expect(rows).toEqual(["1.9 MB", "Argentum edits · 1.9 MB", "Look file · 1.9 MB", "Look file · 1.9 MB"]);
  });
});

describe("Cull", () => {
  /** The frame shown big in Cull, by its preview. */
  const cullPhoto = (host: HTMLElement) => Number(/preview\/(\d+)/.exec(host.querySelector<HTMLImageElement>(".cull-photo img")!.src)![1]);
  const marks = (be: ReturnType<typeof fakeBackend>, from: number) =>
    be.calls.slice(from).filter((c) => c.cmd === "mark_photos").map((c) => c.args);

  /** Opens Cull on a source. */
  const openCull = async (host: HTMLElement, source: string) => {
    await click(sidebarItem(host, source));
    await wait(100);
    await click(byText(host, ".toolbar button", "Cull"));
    await wait(100);
  };

  test("a folder as shots: Enter rejects what Cull suggests in a shot, X rejects a frame, P keeps it, Esc goes back", async () => {
    const be = fakeBackend();
    const host = await renderApp();
    await openCull(host, "Trip");
    expect(title(host)).toBe("Cull · Trip");
    // The burst (301, 302), then 303 and the blurry 304: three shots, from the burst's keeper.
    expect(host.querySelectorAll(".cull-shot")).toHaveLength(3);
    expect(cullPhoto(host)).toBe(302);
    expect(host.querySelector(".cull-suggest")!.textContent).toBe("Cull suggests: keep");

    let from = be.calls.length;
    await key(document.body, "Enter");
    await wait(50);
    expect(marks(be, from)).toEqual([{ ids: [301], marked: true }]);
    // On to the next shot. X rejects it (and moves on); P keeps the blurry one anyway.
    expect(cullPhoto(host)).toBe(303);
    from = be.calls.length;
    await key(document.body, "x");
    await wait(30);
    expect(cullPhoto(host)).toBe(304);
    expect(host.querySelector(".cull-says")!.textContent).toMatch(/Cull suggests: reject.*Blurry everywhere/);
    await key(document.body, "p");
    await wait(50);
    expect(marks(be, from)).toEqual([
      { ids: [303], marked: true },
      { ids: [304], marked: false },
    ]);
    expect(be.marked).toEqual(new Set([301, 303]));

    await key(document.body, "Escape");
    await wait(100);
    expect(title(host)).toBe("Trip");
    expect(tile(host, 301).classList).toContain("is-marked");
    // Kept is nothing: no mark, no word.
    expect(tile(host, 302).querySelector(".badge")).toBeNull();
    expect(tile(host, 302).title).toBe("");
  });

  test("Accept all suggestions rejects what Cull suggests rejecting, where not marked yet", async () => {
    const be = fakeBackend();
    const host = await renderApp();
    await openCull(host, "Fast");
    await key(document.body, "x"); // 202, the keeper, rejected by hand
    await wait(30);
    const from = be.calls.length;
    await click(byText(host, ".cull-head button", /Accept all suggestions/));
    await wait(50);
    expect(marks(be, from)).toEqual([{ ids: [201, 204], marked: true }]);
    expect(be.marked).toEqual(new Set([201, 202, 204]));
    expect(byText(host, ".cull-head button", /Accept all suggestions/).hasAttribute("disabled")).toBe(true);
  });

  test("the Cull button says what it will cull", async () => {
    fakeBackend();
    const host = await renderApp();
    await click(sidebarItem(host, "Trip"));
    await wait(100);
    expect(byText(host, ".toolbar button", "Cull").title).toMatch(/^Cull the 4 photos of this folder and its subfolders:/);
  });

  test("Z shows the frame at 100% from its original; the next frame keeps it; Esc goes back, then leaves", async () => {
    fakeBackend();
    const host = await renderApp();
    await openCull(host, "Trip");
    const full = () => host.querySelector<HTMLImageElement>(".cull-zoom-full");
    expect(full()).toBeNull();
    await key(document.body, "z");
    await wait(20);
    expect(full()!.src).toContain("/full/302?long=0");
    await key(document.body, "ArrowLeft"); // the burst's other frame, still at 100%
    await wait(20);
    expect(full()!.src).toContain("/full/301?long=0");
    await key(document.body, "Escape");
    await wait(20);
    expect(full()).toBeNull();
    expect(title(host)).toBe("Cull · Trip");
    await key(document.body, "Escape");
    await wait(100);
    expect(title(host)).toBe("Trip");
  });

  test("a frame soft where the camera focused shows that point, and Z goes there", async () => {
    const be = fakeBackend();
    be.focusOf.set(303, {
      mode: "Single point",
      points: [
        { x: 0.3, y: 0.4, w: 0.04, h: 0.06, state: "other" },
        { x: 0.7, y: 0.4, w: 0.04, h: 0.06, state: "inFocus" },
      ],
    });
    be.focusMissed.add(303);
    const host = await renderApp();
    await openCull(host, "Trip");
    // The burst's keeper: its file says nothing about focus, Z looks at its face.
    const photo = () => host.querySelector<HTMLElement>(".cull-photo")!;
    expect(photo().title).toBe("Click: 100% here (Z: on the face)");
    expect(photo().querySelector(".focus-points")).toBeNull();

    await key(document.body, "ArrowDown");
    await wait(20);
    expect(cullPhoto(host)).toBe(303);
    expect(host.querySelector(".cull-suggest")!.textContent).toBe("Your call");
    expect(host.querySelector(".cull-says")!.textContent).toContain("Focus missed: the camera focused here");
    expect(photo().title).toBe("Click: 100% here (Z: where the camera focused)");
    // "Here" is drawn: the point it focused on, not the camera's others.
    const drawn = photo().querySelectorAll(".focus-points .af");
    expect([...drawn].map((g) => g.getAttribute("class"))).toEqual(["af inFocus"]);
    expect(photo().querySelector(".focus-points .af rect")!.getAttribute("x")).toBe("70%");

    // At 100%, on the middle of the point (0.72 of the width, 0.43 of the height), drawn there too.
    await key(document.body, "z");
    await wait(20);
    const full = host.querySelector<HTMLImageElement>(".cull-zoom-full")!;
    Object.defineProperty(full, "naturalWidth", { configurable: true, value: 1500 });
    Object.defineProperty(full, "naturalHeight", { configurable: true, value: 1000 });
    await act(async () => {
      full.dispatchEvent(new Event("load"));
    });
    // The spot looked at is in the middle of the box.
    const box = host.querySelector<HTMLElement>(".cull-zoom")!;
    expect(parseFloat(full.style.left)).toBeCloseTo(box.clientWidth / 2 - 0.72 * 1500);
    expect(parseFloat(full.style.top)).toBeCloseTo(box.clientHeight / 2 - 0.43 * 1000);
    expect(host.querySelectorAll(".cull-zoom .focus-points .af.inFocus")).toHaveLength(1);
  });

  test("the line under a frame says where its shot's frames were compared", async () => {
    const be = fakeBackend();
    be.focusOf.set(303, { mode: "Single point", points: [{ x: 0.7, y: 0.4, w: 0.04, h: 0.06, state: "inFocus" }] });
    const host = await renderApp();
    await openCull(host, "Trip");
    const meta = () => host.querySelector(".cull-meta")!.textContent;
    // The burst's files say nothing about focus: their sharpest parts.
    expect(meta()).toContain(" · sharpest edges 0.30‰ of the width (preview)");
    await key(document.body, "ArrowDown");
    await wait(20);
    expect(cullPhoto(host)).toBe(303);
    expect(meta()).toContain(" · edges at the focus point 0.30‰ of the width (preview)");
  });

  test("Ctrl or Shift click selects several frames or shots: X and P act on them all", async () => {
    const be = fakeBackend();
    const host = await renderApp();
    await openCull(host, "Trip");
    // The burst's other frame, with the one shown (302).
    await click(host.querySelectorAll(".cull-frame")[0], { ctrlKey: true });
    expect(host.querySelector(".cull-selected")!.textContent).toMatch(/^2 selected/);
    let from = be.calls.length;
    await key(document.body, "x");
    await wait(30);
    expect(marks(be, from)).toEqual([{ ids: [301, 302], marked: true }]);
    expect(host.querySelector(".cull-selected")).toBeNull();
    // The second and third shots.
    await click(host.querySelectorAll(".cull-shot")[1]);
    await click(host.querySelectorAll(".cull-shot")[2], { shiftKey: true });
    from = be.calls.length;
    await key(document.body, "x");
    await wait(30);
    expect(marks(be, from)).toEqual([{ ids: [303, 304], marked: true }]);
    // Then K takes them all back out.
    await click(host.querySelectorAll(".cull-shot")[1]);
    await click(host.querySelectorAll(".cull-shot")[2], { shiftKey: true });
    from = be.calls.length;
    await key(document.body, "k");
    await wait(30);
    expect(marks(be, from)).toEqual([{ ids: [303, 304], marked: false }]);
    expect(be.marked).toEqual(new Set([301, 302]));
  });

  /** The frames compared side by side, by id, and the one looked at. */
  const panes = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>(".cull-pane")].map((p) => Number(p.dataset.frame));
  const looked = (host: HTMLElement) => Number(host.querySelector<HTMLElement>(".cull-pane.current")?.dataset.frame);

  test("C compares a frame with the next ones of its burst: arrows move through them, X and P act on the one looked at", async () => {
    const be = fakeBackend();
    be.burst([301, 302, 303, 304]);
    const host = await renderApp();
    await openCull(host, "Trip");
    expect(host.querySelector(".cull-keys")!.textContent).toContain("C compare");
    await key(document.body, "c");
    // From the keeper on: three frames.
    expect(panes(host)).toEqual([302, 303, 304]);
    expect(looked(host)).toBe(302);
    expect(host.querySelector(".cull-photo")).toBeNull();
    // Each with what Cull says, the keeper starred.
    const pane = (id: number) => host.querySelector<HTMLElement>(`.cull-pane[data-frame="${id}"]`)!;
    expect(pane(302).querySelector(".cull-suggest")!.textContent).toBe("Keep");
    expect(pane(302).querySelector(".cull-keeper")).not.toBeNull();
    expect(pane(303).querySelector(".cull-suggest")!.textContent).toBe("Reject");
    expect(pane(303).textContent).toContain("Same shot: frame 2 is better");

    // The frames stay while the one looked at moves; past the first, they slide.
    await key(document.body, "ArrowRight");
    await key(document.body, "ArrowRight");
    expect(panes(host)).toEqual([302, 303, 304]);
    expect(looked(host)).toBe(304);
    for (let i = 0; i < 3; i++) await key(document.body, "ArrowLeft");
    expect(panes(host)).toEqual([301, 302, 303]);
    expect(looked(host)).toBe(301);

    let from = be.calls.length;
    await key(document.body, "x");
    await wait(30);
    expect(marks(be, from)).toEqual([{ ids: [301], marked: true }]);
    expect(pane(301).querySelector(".cull-stamp.rejected")).not.toBeNull();
    expect(looked(host)).toBe(302);
    from = be.calls.length;
    await key(document.body, "p");
    await wait(30);
    expect(marks(be, from)).toEqual([{ ids: [302], marked: false }]);
    expect(looked(host)).toBe(303);
    // A click on another frame looks at it (no 100% yet).
    await click(pane(301).querySelector(".cull-pane-photo")!);
    expect(looked(host)).toBe(301);
    expect(host.querySelector(".cull-zoom")).toBeNull();

    // Esc: back to one frame, then out of Cull.
    await key(document.body, "Escape");
    expect(host.querySelector(".cull-pane")).toBeNull();
    expect(cullPhoto(host)).toBe(301);
    expect(title(host)).toBe("Cull · Trip");
    await key(document.body, "Escape");
    await wait(100);
    expect(title(host)).toBe("Trip");
  });

  test("a button by the frames turns compare on and off, says its key and sets how many; a shot of one frame has nothing to compare", async () => {
    fakeBackend();
    const host = await renderApp();
    await openCull(host, "Trip");
    const button = () => host.querySelector<HTMLButtonElement>(".cull-compare-btn")!;
    const picker = () => host.querySelector<HTMLElement>(".cull-compare-count");
    const sizes = () => [...picker()!.querySelectorAll("button")].map((b) => [b.textContent, b.getAttribute("aria-pressed"), b.disabled]);

    // One frame shown: the button says what it does and its key, nothing else.
    expect(button().getAttribute("aria-pressed")).toBe("false");
    expect(button().textContent).toBe("Compare framesC");
    expect(button().querySelector("kbd")!.textContent).toBe("C");
    expect(button().disabled).toBe(false);
    expect(picker()).toBeNull();

    // On: the burst's two frames, the button says how to leave, and how many is offered (3 and 4: more than the burst).
    await click(button());
    expect(panes(host)).toEqual([301, 302]);
    expect(button().getAttribute("aria-pressed")).toBe("true");
    expect(button().textContent).toBe("Close compareC");
    expect(sizes()).toEqual([
      ["2", "true", false],
      ["3", "false", true],
      ["4", "false", true],
    ]);
    // Off again, by the button or by C; the key and the button are one switch.
    await click(button());
    expect(host.querySelector(".cull-pane")).toBeNull();
    expect(cullPhoto(host)).toBe(302);
    expect(picker()).toBeNull();
    await key(document.body, "c");
    expect(button().getAttribute("aria-pressed")).toBe("true");
    await key(document.body, "c");
    expect(button().getAttribute("aria-pressed")).toBe("false");

    // A shot of one frame: nothing to compare, by the button or by C.
    await key(document.body, "ArrowDown");
    expect(cullPhoto(host)).toBe(303);
    expect(button().disabled).toBe(true);
    expect(button().title).toBe("One frame in this shot: nothing to compare");
    await key(document.body, "c");
    expect(host.querySelector(".cull-pane")).toBeNull();
  });

  test("a burst with people is compared from the start; × closes compare for the rest of the shoot, a note says C opens it again", async () => {
    const be = fakeBackend();
    be.burst([301, 302]);
    be.burst([303, 304]);
    const face = (photoId: number) => ({ id: photoId * 10, photoId, personId: null, name: null, bbox: [0.4, 0.2, 0.5, 0.4] as [number, number, number, number] });
    be.facesIn.set(302, [face(302)]);
    be.facesIn.set(304, [face(304)]);
    const host = await renderApp();
    await openCull(host, "Trip");
    const button = () => host.querySelector<HTMLButtonElement>(".cull-compare-btn")!;
    const note = () => host.querySelector(".cull-compare-note")?.textContent ?? null;
    expect(panes(host)).toEqual([301, 302]);
    expect(button().getAttribute("aria-pressed")).toBe("true");
    expect(note()).toBeNull();

    // Closed with its ×: one frame, and a note where it would have opened.
    await click(host.querySelector(".cull-compare-close")!);
    expect(host.querySelector(".cull-pane")).toBeNull();
    expect(cullPhoto(host)).toBe(302);
    expect(note()).toBe("Compare closed for this shoot · C opens it again");
    // The next burst with people stays as one frame too.
    await key(document.body, "ArrowDown");
    expect(cullPhoto(host)).toBe(304);
    expect(host.querySelector(".cull-pane")).toBeNull();
    expect(note()).not.toBeNull();
    // C opens it again (here and on); Esc closes it for the shoot again.
    await key(document.body, "c");
    expect(panes(host)).toEqual([303, 304]);
    expect(note()).toBeNull();
    await key(document.body, "ArrowUp");
    expect(panes(host)).toEqual([301, 302]);
    await key(document.body, "Escape");
    expect(host.querySelector(".cull-pane")).toBeNull();
    expect(note()).not.toBeNull();
    expect(title(host)).toBe("Cull · Trip");
  });

  test("how many frames are compared is picked on screen too, and kept", async () => {
    const be = fakeBackend();
    be.burst([301, 302, 303, 304]);
    const host = await renderApp();
    await openCull(host, "Trip");
    await click(host.querySelector(".cull-compare-btn")!);
    expect(panes(host)).toEqual([302, 303, 304]);
    const size = (n: number) => [...host.querySelectorAll<HTMLButtonElement>(".cull-compare-count button")].find((b) => b.textContent === String(n))!;
    expect(size(3).getAttribute("aria-pressed")).toBe("true");
    await click(size(4));
    expect(panes(host)).toEqual([301, 302, 303, 304]);
    expect(size(4).getAttribute("aria-pressed")).toBe("true");
    expect(localStorage.getItem("shoebox.cullCompare")).toBe("4");
    await click(size(2));
    // The window stays where it was while the frame looked at is in it.
    expect(panes(host)).toEqual([301, 302]);
    // Frames selected are compared instead: the picker says so.
    await click(host.querySelectorAll(".cull-frame")[3], { ctrlKey: true });
    expect(panes(host)).toEqual([302, 304]);
    expect(host.querySelector(".cull-compare-count")).toBeNull();
    expect(host.querySelector(".cull-comparing")!.textContent).toContain("the 2 selected");
  });

  test("2, 3 and 4 say how many frames are compared; frames selected are compared instead", async () => {
    const be = fakeBackend();
    be.burst([301, 302, 303, 304]);
    const host = await renderApp();
    await openCull(host, "Trip");
    await key(document.body, "c");
    await key(document.body, "2");
    expect(panes(host)).toEqual([302, 303]);
    await key(document.body, "4");
    expect(panes(host)).toEqual([301, 302, 303, 304]);
    expect(localStorage.getItem("shoebox.cullCompare")).toBe("4");

    // Two frames selected: those two, X still on the one looked at.
    await click(host.querySelectorAll(".cull-frame")[3], { ctrlKey: true });
    expect(panes(host)).toEqual([302, 304]);
    expect(looked(host)).toBe(304);
    const from = be.calls.length;
    await key(document.body, "x");
    await wait(30);
    expect(marks(be, from)).toEqual([{ ids: [304], marked: true }]);
    expect(panes(host)).toEqual([302, 304]);
    await key(document.body, "ArrowLeft");
    expect(looked(host)).toBe(302);
    // Esc clears the selection first: the burst again.
    await key(document.body, "Escape");
    expect(panes(host)).toEqual([301, 302, 303, 304]);
  });

  test("Z puts every frame compared at 100% on the same spot; dragging one moves them all", async () => {
    const be = fakeBackend();
    be.burst([301, 302, 303, 304]);
    const host = await renderApp();
    await openCull(host, "Trip");
    await key(document.body, "c");
    await key(document.body, "z");
    await wait(20);
    const fulls = () => [...host.querySelectorAll<HTMLImageElement>(".cull-zoom-full")];
    expect(fulls().map((f) => /full\/(\d+)\?long=0/.exec(f.src)![1])).toEqual(["302", "303", "304"]);
    for (const full of fulls()) {
      Object.defineProperty(full, "naturalWidth", { configurable: true, value: 1500 });
      Object.defineProperty(full, "naturalHeight", { configurable: true, value: 1000 });
      await act(async () => {
        full.dispatchEvent(new Event("load"));
      });
    }
    // The keeper's spot (its face, 0.5 x 0.3) in the middle of each.
    const lefts = () => fulls().map((f) => parseFloat(f.style.left));
    expect(lefts()).toEqual([620 - 750, 620 - 750, 620 - 750]);
    expect(fulls().map((f) => parseFloat(f.style.top))).toEqual([400 - 300, 400 - 300, 400 - 300]);

    const zoom = host.querySelectorAll(".cull-zoom")[2];
    await act(async () => {
      zoom.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, clientX: 500, clientY: 300 }));
      window.dispatchEvent(new MouseEvent("mousemove", { clientX: 440, clientY: 300 }));
      window.dispatchEvent(new MouseEvent("mouseup", { clientX: 440, clientY: 300 }));
    });
    expect(lefts()).toEqual([620 - 810, 620 - 810, 620 - 810]);
    expect(host.querySelectorAll(".cull-zoom")).toHaveLength(3);
    // Esc: back to the frames fitted, still compared.
    await key(document.body, "Escape");
    expect(fulls()).toHaveLength(0);
    expect(panes(host)).toEqual([302, 303, 304]);
  });

  test("faces compared: a row per face across the frames, by person or place; a click on one looks at its frame", async () => {
    const be = fakeBackend();
    be.burst([301, 302, 303, 304]);
    const face = (id: number, photoId: number, bbox: [number, number, number, number], personId: number | null = null) => ({
      id,
      photoId,
      personId,
      name: personId === 7 ? "Ana" : null,
      bbox,
    });
    // Ana moved between frames (matched by who she is); the other face stayed (matched by where).
    be.facesIn.set(302, [face(1, 302, [0.1, 0.1, 0.2, 0.3], 7), face(2, 302, [0.55, 0.2, 0.75, 0.5])]);
    be.facesIn.set(303, [face(4, 303, [0.4, 0.1, 0.5, 0.3], 7), face(3, 303, [0.57, 0.21, 0.77, 0.51])]);
    const host = await renderApp();
    // A burst with people: compared from the start.
    await openCull(host, "Trip");
    await wait(50);
    expect(be.calls.filter((c) => c.cmd === "faces_in_photos").map((c) => c.args.photoIds)).toEqual([[302, 303, 304]]);
    const rows = [...host.querySelectorAll<HTMLElement>(".cull-face-row")];
    const faces = (row: HTMLElement) => [...row.querySelectorAll<HTMLElement>(".cull-face")].map((f) => Number(f.dataset.face ?? 0));
    // The larger face first; no face in the third frame.
    expect(rows.map(faces)).toEqual([
      [2, 3, 0],
      [1, 4, 0],
    ]);
    expect(rows[1].querySelector(".cull-face-name")!.textContent).toBe("Ana");
    // Cut from each photo's own preview.
    expect(rows[0].querySelector<HTMLImageElement>('.cull-face[data-face="3"] img')!.src).toMatch(/\/original\/303\?r=1$/);

    await click(rows[1].querySelector('.cull-face[data-face="4"]')!);
    expect(looked(host)).toBe(303);
  });

  test("originals Look closer couldn't read are named, with why", async () => {
    const be = fakeBackend();
    be.unreadableOriginals([{ id: 303, name: "IMG_303.CR3", reason: "IMG_303.CR3: the file couldn't be read" }]);
    const host = await renderApp();
    await openCull(host, "Trip");
    const warn = host.querySelector<HTMLElement>(".cull-unreadable")!;
    expect(warn.textContent!.trim()).toBe("1 original couldn't be read");
    expect(warn.title).toBe("IMG_303.CR3: IMG_303.CR3: the file couldn't be read");
  });

  test("faces found in the background don't reload a shoot until they all are", async () => {
    const be = fakeBackend();
    const host = await renderApp();
    await openCull(host, "Trip");
    const shoots = () => be.calls.filter((c) => c.cmd === "cull_shoot").length;
    const before = shoots();
    for (let i = 0; i < 5; i++) {
      await act(() => emit("ai-progress", { task: "faces", done: i, total: 10, gpu: false, finished: false, error: null }));
      await wait(500);
    }
    expect(shoots()).toBe(before);
  });

  const problemsToggle = (host: HTMLElement) =>
    host.querySelector<HTMLElement>('.viewbar [aria-pressed][title*="what Cull found"]')!;

  test("what Cull found shows on thumbnails only when asked", async () => {
    fakeBackend();
    const host = await renderApp();
    expect(tile(host, 204).querySelector(".badge.problem")).toBeNull();
    await click(problemsToggle(host));
    expect(problemsToggle(host).getAttribute("aria-pressed")).toBe("true");
    expect(tile(host, 204).querySelector(".badge.problem")!.getAttribute("title")).toBe("Blurry");
    expect(tile(host, 203).querySelector(".badge.problem")).toBeNull();
    expect(localStorage.getItem("shoebox.showProblems")).toBe("1");
    localStorage.removeItem("shoebox.showProblems");
  });

  test("with Cull's badges on, the photos on screen are measured and their badges follow", async () => {
    const be = fakeBackend();
    be.unmeasured(203, 2); // very dark, once measured
    const host = await renderApp();
    await wait(400);
    const asked = () => be.calls.filter((c) => c.cmd === "cull_flags").flatMap((c) => c.args.ids as number[]);
    expect(asked()).toEqual([]); // badges off: nothing measured
    await click(problemsToggle(host));
    expect(tile(host, 203).querySelector(".badge.problem")).toBeNull();
    await wait(400);
    expect(asked()).toContain(203);
    expect(tile(host, 203).querySelector(".badge.problem")!.getAttribute("title")).toBe("Very dark");
    localStorage.removeItem("shoebox.showProblems");
  });

  test("a photo whose only problem is closed eyes has a badge of its own", async () => {
    const be = fakeBackend();
    be.unmeasured(203, 256); // eyes closed, once measured
    const host = await renderApp();
    await click(problemsToggle(host));
    await wait(400);
    const eyes = tile(host, 203).querySelector(".badge.problem")!;
    expect(eyes.getAttribute("title")).toBe("Eyes closed");
    expect(eyes.classList.contains("eyes")).toBe(true);
    expect(tile(host, 204).querySelector(".badge.problem")!.classList.contains("eyes")).toBe(false);
    localStorage.removeItem("shoebox.showProblems");
  });
});

describe("asking for Cull's eye model", () => {
  const ask = (host: HTMLElement) => host.querySelector<HTMLElement>(".eyes-ask");
  const openCull = async (host: HTMLElement) => {
    await click(sidebarItem(host, "Trip"));
    await wait(100);
    await click(byText(host, ".toolbar button", "Cull"));
    await wait(100);
  };
  const leaveCull = async () => {
    await key(document.body, "Escape");
    await wait(100);
  };

  test("opening Cull without it asks, Download shows its progress, then Cull doesn't ask again", async () => {
    const be = fakeBackend();
    be.withoutModel("expressions");
    const host = await renderApp();
    await openCull(host);
    expect(title(host)).toBe("Cull · Trip");
    expect(ask(host)!.textContent).toMatch(/Check eyes in Cull?/);
    expect(ask(host)!.textContent).toMatch(/Settings > AI models/);
    // The model only: the runtime is here.
    expect(byText(ask(host)!, "button", /^Download/).textContent).toBe("Download (5.7 MB)");
    await click(byText(ask(host)!, "button", /^Download/));
    await wait(80);
    expect(be.calls.filter((c) => c.cmd === "model_download").map((c) => c.args)).toEqual([{ id: "expressions" }]);
    expect(ask(host)!.querySelector(".model-progress")!.textContent).toMatch(/of 5.7 MB/);
    await wait(150);
    expect(ask(host)!.textContent).toMatch(/Downloaded and checked/);
    await click(byText(ask(host)!, "button", "Close"));
    await wait(30);
    expect(ask(host)).toBeNull();
    // Cull is still open, and asks no more now that the model is here.
    expect(title(host)).toBe("Cull · Trip");
    await leaveCull();
    await openCull(host);
    expect(ask(host)).toBeNull();
    expect(be.calls.filter((c) => c.cmd === "save_settings")).toHaveLength(0);
  });

  test("Not now asks again next time; Don't ask again is remembered in the settings", async () => {
    const be = fakeBackend();
    be.withoutModel("expressions");
    be.withoutModel("runtime-gpu");
    const host = await renderApp();
    await openCull(host);
    // No runtime either: both are downloaded.
    expect(ask(host)!.textContent).toMatch(/and an AI runtime/);
    await click(byText(ask(host)!, "button", "Not now"));
    await wait(30);
    expect(ask(host)).toBeNull();
    expect(title(host)).toBe("Cull · Trip");
    await leaveCull();

    await openCull(host);
    await click(byText(ask(host)!, "label", /Don't ask again/).querySelector("input")!);
    // Escape closes the question, not Cull.
    await key(document.body, "Escape");
    await wait(50);
    expect(ask(host)).toBeNull();
    expect(title(host)).toBe("Cull · Trip");
    expect(be.calls.filter((c) => c.cmd === "save_settings").at(-1)?.args.settings).toMatchObject({
      askEyesModel: false,
      privateLockMinutes: 5,
    });
    expect(be.calls.filter((c) => c.cmd === "model_download")).toHaveLength(0);
    await leaveCull();
    await openCull(host);
    expect(ask(host)).toBeNull();
  });

  test("with the model here, Cull never asks", async () => {
    const be = fakeBackend();
    const host = await renderApp();
    await openCull(host);
    expect(title(host)).toBe("Cull · Trip");
    expect(ask(host)).toBeNull();
    expect(be.calls.filter((c) => c.cmd === "model_download")).toHaveLength(0);
  });
});

describe("the viewer", () => {
  test("a double click opens a photo, Esc closes it and leaves it selected", async () => {
    fakeBackend();
    const host = await renderApp();
    await doubleClick(tile(host, 202));
    await wait(50);
    expect(viewer(host)).not.toBeNull();
    expect(viewer(host)!.querySelector("h2")!.textContent).toBe("IMG_202.jpg");

    await key(document.body, "Escape");
    expect(viewer(host)).toBeNull();
    expect(tile(host, 202).classList).toContain("is-selected");
    expect(title(host)).toBe("All photos"); // Esc closed the viewer, not the view
  });

  test("Folder shows the folder the photo is in, with it selected; Back returns to the photo", async () => {
    const be = fakeBackend();
    const host = await renderApp();
    await doubleClick(tile(host, 202));
    await wait(50);

    const from = be.calls.length;
    await click(byText(viewer(host)!, ".loc-actions button", "Folder"));
    await wait(100);
    expect(viewer(host)).toBeNull();
    expect(title(host)).toBe("Fast");
    expect(gridIds(host)).toEqual(photosOf(20));
    expect(tile(host, 202).classList).toContain("is-selected");
    expect(be.cmdsSince(from).filter((c) => c !== "get_photo").sort()).toEqual(["facets", "list_photos", "show_edits"]);
    expect(backButton(host)).not.toBeNull();

    await click(backButton(host)!);
    await wait(100);
    expect(title(host)).toBe("All photos");
    expect(gridIds(host)).toEqual(ALL);
    expect(viewer(host)!.querySelector("h2")!.textContent).toBe("IMG_202.jpg");
    expect(backButton(host)).toBeNull();
  });

  /** The viewer's picture has arrived (jsdom loads none): 1500 x 1000. */
  const pictureIn = async (host: HTMLElement) => {
    const img = viewer(host)!.querySelector<HTMLImageElement>(".viewer-img")!;
    Object.defineProperty(img, "naturalWidth", { configurable: true, value: 1500 });
    Object.defineProperty(img, "naturalHeight", { configurable: true, value: 1000 });
    await act(async () => {
      img.dispatchEvent(new Event("load"));
    });
  };
  const focusToggle = (host: HTMLElement) => viewer(host)!.querySelector<HTMLButtonElement>(".focus-toggle")!;
  const focusLine = (host: HTMLElement) =>
    [...viewer(host)!.querySelectorAll("dt")].find((dt) => dt.textContent === "Focus")?.nextElementSibling?.textContent;

  test("focus points: off until F, then on every photo and the next time; a photo whose file says nothing says so", async () => {
    const be = fakeBackend();
    be.focusOf.set(202, {
      mode: "Single point",
      points: [
        { x: 0.1, y: 0.4, w: 0.02, h: 0.03, state: "other" },
        { x: 0.6, y: 0.3, w: 0.02, h: 0.03, state: "inFocus" },
        { x: 0.5, y: 0.5, w: 0.02, h: 0.03, state: "other" },
      ],
    });
    const host = await renderApp();
    await doubleClick(tile(host, 202));
    await wait(50);
    await pictureIn(host);
    // Off until asked for; the panel says it anyway.
    expect(viewer(host)!.querySelector(".focus-points")).toBeNull();
    expect(focusToggle(host).getAttribute("aria-pressed")).toBe("false");
    expect(focusLine(host)).toBe("Focus confirmed on 1 of 3 · Single point");

    await key(document.body, "f");
    expect(focusToggle(host).getAttribute("aria-pressed")).toBe("true");
    const drawn = viewer(host)!.querySelectorAll(".focus-points .af");
    expect([...drawn].map((g) => g.getAttribute("class"))).toEqual(["af other", "af other", "af inFocus"]);
    expect(viewer(host)!.querySelector(".focus-points .af.inFocus rect")!.getAttribute("x")).toBe("60%");
    // With the points shown, the panel's line is their legend.
    expect(viewer(host)!.querySelector(".focus-summary .af-swatch.inFocus")).not.toBeNull();

    // The next photo's file says nothing: no points, and the switch says so.
    await key(document.body, "ArrowRight");
    await wait(50);
    await pictureIn(host);
    expect(viewer(host)!.querySelector("h2")!.textContent).toBe("IMG_203.jpg");
    expect(viewer(host)!.querySelector(".focus-points")).toBeNull();
    expect(focusToggle(host).textContent).toBe("Focus not recorded");
    expect(focusLine(host)).toBeUndefined();

    // Still on the next time the viewer opens.
    await key(document.body, "Escape");
    await doubleClick(tile(host, 202));
    await wait(50);
    await pictureIn(host);
    expect(viewer(host)!.querySelectorAll(".focus-points .af")).toHaveLength(3);

    // Off again: the photo as it is.
    await click(focusToggle(host));
    expect(viewer(host)!.querySelector(".focus-points")).toBeNull();
    expect(focusToggle(host).getAttribute("aria-pressed")).toBe("false");
  });

  test("a photo the camera focused but Cull finds blurry says both: focus confirmed, then the blur", async () => {
    const be = fakeBackend();
    be.focusOf.set(202, { mode: "Expanded point", points: [{ x: 0.1, y: 0.2, w: 0.4, h: 0.5, state: "inFocus" }] });
    be.foundIn.set(202, [
      { problem: "bright", text: "Very bright" },
      { problem: "blurry", text: "Blurry everywhere: 1.6 s at 37 mm is slow for a steady hand" },
    ]);
    const host = await renderApp();
    await doubleClick(tile(host, 202));
    await wait(50);
    const row = (name: string) =>
      [...viewer(host)!.querySelectorAll("dt")].find((dt) => dt.textContent === name)?.nextElementSibling?.textContent;
    expect(focusLine(host)).toBe("Focus confirmed · Expanded point");
    // Never broken across lines in the narrow panel.
    expect(viewer(host)!.querySelector(".focus-summary .nowrap")!.textContent).toBe("Focus confirmed");
    // Only what is about sharpness: the rest shows in the photo itself.
    expect(row("Sharpness")).toBe("Blurry everywhere: 1.6 s at 37 mm is slow for a steady hand");

    // Nothing found (or not measured yet): no line.
    await key(document.body, "ArrowRight");
    await wait(50);
    expect(viewer(host)!.querySelector("h2")!.textContent).toBe("IMG_203.jpg");
    expect(row("Sharpness")).toBeUndefined();
  });
});

describe("People", () => {
  test("a person's photos, then Back to People", async () => {
    const be = fakeBackend();
    const host = await renderApp();
    await click(sidebarItem(host, "People"));
    expect(title(host)).toBe("People");
    expect([...host.querySelectorAll(".person-name")].map((e) => e.textContent?.trim())).toEqual(["Ana", "Add a name"]);

    await click(host.querySelector(".person-face")!);
    expect(title(host)).toBe("Ana");
    await wait(100);
    expect(be.calls.filter((c) => c.cmd === "list_photos").at(-1)!.args.scope).toEqual({ kind: "person", id: 7 });
    expect(gridIds(host)).toEqual([101, 201, 301]);
    expect(gridStack(host).classList).not.toContain("stale");

    await click(backButton(host)!);
    expect(title(host)).toBe("People");
    expect(host.querySelector(".people-wrap")).not.toBeNull();

    // Esc is Back too.
    await click(host.querySelector(".person-face")!);
    await wait(100);
    await key(document.body, "Escape");
    expect(title(host)).toBe("People");
  });

  test("Check: findings by kind, each fixed in one click through the usual moves and merges, each with Undo", async () => {
    const be = fakeBackend();
    be.addPerson(checkPerson(9, "Bea", 90), [103]);
    be.addPerson(checkPerson(10, "Bee", 91), [203]);
    be.peopleCheck({
      people: 3,
      faces: 40,
      left: 0,
      // Ana twice in photo 101: face 2 is someone else.
      twice: [{ personId: 7, photoId: 101, faces: [checkFace(1, 101, 0.9), checkFace(2, 101, 0.1)], elsewhere: [2], left: false }],
      ageJumps: [],
      likeOthers: [
        { personId: 7, face: checkFace(3, 201, 0.2), otherId: 9, other: 0.8, near: true, left: false },
        { personId: 7, face: checkFace(4, 301, 0.3), otherId: 10, other: 0.7, near: false, left: false },
      ],
      samePeople: [{ personId: 9, otherId: 10, similarity: 0.7, sameName: false, together: 0, left: false }],
    });
    const host = await renderApp();
    await click(sidebarItem(host, "People"));
    await click(byText(host, ".people-bar button", "Check"));
    await wait(100);
    expect(be.calls.filter((c) => c.cmd === "check_people")).toHaveLength(1);
    const dialog = host.querySelector(".check-modal")!;
    expect([...dialog.querySelectorAll(".check-section h3")].map((h) => h.textContent)).toEqual([
      "Twice in one photo 1",
      "More like someone else 1",
      "Unsure: more like someone else, far apart in time 1",
      "One person under two names? 1",
    ]);
    const cards = () => [...dialog.querySelectorAll<HTMLElement>(".check-card")];
    const ticks = (c: HTMLElement) => [...c.querySelectorAll(".stray")].map((s) => s.classList.contains("on"));
    const action = (c: HTMLElement) => c.querySelector<HTMLButtonElement>(".check-card-foot button.primary")!;
    // Suggested faces come ticked; the unsure ones don't.
    expect(cards().map(ticks)).toEqual([[false, true], [true], [false], []]);
    expect(cards().map((c) => action(c).textContent)).toEqual([
      "Move 1 face out",
      "Move 1 face to Bea",
      "Move 0 faces to Bee",
      "Same person",
    ]);
    expect(action(cards()[2]).disabled).toBe(true);

    // Twice: the unlike face leaves for whoever it resembles; Undo puts it back.
    let from = be.calls.length;
    await click(action(cards()[0]));
    await wait(100);
    expect(be.calls.slice(from).find((c) => c.cmd === "reassign_faces")!.args).toEqual({
      faceIds: [2],
      to: { kind: "elsewhere" },
    });
    expect(be.cmdsSince(from)).toContain("people"); // People reloaded
    expect(cards()[0].querySelector(".check-card-foot")!.textContent).toBe("1 face moved.Undo");
    from = be.calls.length;
    await click(byText(cards()[0], "button", "Undo"));
    await wait(100);
    expect(be.calls.slice(from).find((c) => c.cmd === "restore_faces")!.args).toEqual({
      placements: [{ faceId: 2, personId: 7, byHand: false, seen: true }],
    });
    expect(action(cards()[0]).textContent).toBe("Move 1 face out");

    // Unticked, a face stays where it is; ticked, it moves to the one it looks like.
    await click(cards()[1].querySelector(".stray")!);
    expect(action(cards()[1]).textContent).toBe("Move 0 faces to Bea");
    await click(cards()[1].querySelector(".stray")!);
    from = be.calls.length;
    await click(action(cards()[1]));
    await wait(100);
    expect(be.calls.slice(from).find((c) => c.cmd === "reassign_faces")!.args).toEqual({
      faceIds: [3],
      to: { kind: "person", id: 9 },
    });

    // Same person: Bee joins Bea. What was about Bee waits for "Check again"; Undo brings her back.
    from = be.calls.length;
    await click(action(cards()[3]));
    await wait(100);
    expect(be.calls.slice(from).find((c) => c.cmd === "merge_people")!.args).toEqual({ ids: [9, 10], into: 9 });
    expect(cards()[3].querySelector(".check-card-foot")!.textContent).toBe("Now one person: Bea.Undo");
    expect(cards()[2].querySelector(".check-card-foot")!.textContent).toBe("Changed since the check: check again.");
    from = be.calls.length;
    await click(byText(cards()[3], "button", "Undo"));
    await wait(100);
    expect(be.calls.slice(from).find((c) => c.cmd === "unmerge_people")!.args).toEqual({
      merged: { into: 9, name: "Bea", joined: [{ id: 10, name: "Bee", ignored: false, createdAt: 0, faces: [91] }] },
    });
    expect(action(cards()[2]).textContent).toBe("Move 0 faces to Bee");
    expect(action(cards()[3]).textContent).toBe("Same person");

    // Check again asks once more; Esc closes.
    await click(byText(dialog, ".modal-head button", "Check again"));
    await wait(100);
    expect(be.calls.filter((c) => c.cmd === "check_people")).toHaveLength(2);
    await key(document.body, "Escape");
    expect(host.querySelector(".check-modal")).toBeNull();
  });

  describe("merges, each with Undo in the status bar", () => {
    const someone = (id: number, name: string, cover: number) => ({
      id,
      name,
      faces: 1,
      photos: 1,
      cover,
      ignored: false,
      isNew: false,
      newPhotos: 0,
    });
    const names = (host: HTMLElement) => [...host.querySelectorAll(".person-name")].map((e) => e.textContent?.trim());
    const status = (host: HTMLElement) => host.querySelector(".statusbar .status-left")?.textContent;
    const undo = (host: HTMLElement) => byText(host, ".statusbar button", "Undo");
    const lastArgs = (be: ReturnType<typeof fakeBackend>, cmd: string) => be.calls.filter((c) => c.cmd === cmd).at(-1)!.args;

    test("Merge into one person: the named one stays; Undo makes them two again", async () => {
      const be = fakeBackend();
      const host = await renderApp();
      await click(sidebarItem(host, "People"));
      for (const tick of [...host.querySelectorAll(".person-face .tick")]) await click(tick);
      await click(byText(host, ".people-bar button", "Merge into one person"));
      await wait(100);
      expect(lastArgs(be, "merge_people")).toEqual({ ids: [7, 8], into: 7 });
      expect(names(host)).toEqual(["Ana"]);
      expect(status(host)).toBe("An unnamed person is now part of Ana.");

      await click(undo(host));
      await wait(100);
      expect(lastArgs(be, "unmerge_people")).toEqual({
        merged: { into: 7, name: "Ana", joined: [{ id: 8, name: null, ignored: false, createdAt: 0, faces: [2] }] },
      });
      expect(names(host)).toEqual(["Ana", "Add a name"]);
      expect(status(host)).toBe("Ana and an unnamed person are apart again.");
      expect(host.querySelector(".statusbar button")).toBeNull();
    });

    test("Same person while naming someone: Undo brings them back under their name", async () => {
      const be = fakeBackend();
      be.addPerson(someone(9, "Bea", 90), [103]);
      be.addPerson(someone(10, "Bee", 91), [203]);
      const host = await renderApp();
      await click(sidebarItem(host, "People"));
      await click(byText(host, ".person-name", "Bee"));
      await type(host.querySelector<HTMLInputElement>(".person-name-input")!, "Bea");
      await click(byText(host, ".name-suggest .same-person", "Same person"));
      await wait(100);
      expect(lastArgs(be, "merge_people")).toEqual({ ids: [10, 9], into: 9 });
      expect(names(host)).toEqual(["Ana", "Bea", "Add a name"]);
      expect(status(host)).toBe("Bee is now part of Bea.");

      await click(undo(host));
      await wait(100);
      expect(lastArgs(be, "unmerge_people")).toEqual({
        merged: { into: 9, name: "Bea", joined: [{ id: 10, name: "Bee", ignored: false, createdAt: 0, faces: [91] }] },
      });
      expect(names(host)).toEqual(["Ana", "Bea", "Bee", "Add a name"]);
      expect(status(host)).toBe("Bea and Bee are apart again.");
    });

    test("a name ending in a full stop ends the sentence once", async () => {
      fakeBackend().addPerson(someone(9, "Bea Jr.", 90), [103]);
      const host = await renderApp();
      await click(sidebarItem(host, "People"));
      await click(byText(host, ".person-name", "Add a name"));
      await type(host.querySelector<HTMLInputElement>(".person-name-input")!, "Bea");
      await click(byText(host, ".name-suggest .same-person", "Same person"));
      await wait(100);
      expect(status(host)).toBe("An unnamed person is now part of Bea Jr.");
    });

    /** People > Bee's page > her name box: "Same person" as Bea. */
    const mergeOnPage = async (be: ReturnType<typeof fakeBackend>, host: HTMLElement) => {
      await click(sidebarItem(host, "People"));
      await click(card(host, "Bee").querySelector(".person-face")!);
      await wait(100);
      expect(title(host)).toBe("Bee");
      expect(gridIds(host)).toEqual([203]);

      await click(host.querySelector(".title-name")!);
      await type(host.querySelector<HTMLInputElement>(".title-name-input")!, "Bea");
      await click(byText(host, ".name-suggest .same-person", "Same person"));
      await wait(100);
      expect(lastArgs(be, "merge_people")).toEqual({ ids: [10, 9], into: 9 });
      expect(title(host)).toBe("Bea");
      expect(gridIds(host)).toEqual([103, 203]);
      expect(status(host)).toBe("Bee is now part of Bea.");
    };
    const card = (host: HTMLElement, name: string) =>
      [...host.querySelectorAll(".person")].find((c) => c.querySelector(".person-name")?.textContent?.trim() === name)!;

    test("from a person's page: their photos join the other's page; Undo goes back to theirs", async () => {
      const be = fakeBackend();
      be.addPerson(someone(9, "Bea", 90), [103]);
      be.addPerson(someone(10, "Bee", 91), [203]);
      const host = await renderApp();
      await mergeOnPage(be, host);

      await click(undo(host));
      await wait(100);
      expect(lastArgs(be, "unmerge_people")).toEqual({
        merged: { into: 9, name: "Bea", joined: [{ id: 10, name: "Bee", ignored: false, createdAt: 0, faces: [91] }] },
      });
      expect(title(host)).toBe("Bee");
      expect(gridIds(host)).toEqual([203]);
      expect(status(host)).toBe("Bea and Bee are apart again.");

      // Back still goes to People, where they are two again.
      await click(backButton(host)!);
      expect(title(host)).toBe("People");
      expect(names(host)).toEqual(["Ana", "Bea", "Bee", "Add a name"]);
    });

    test("from a person's page, when someone new got their id meanwhile: Undo goes to People, where they are back", async () => {
      const be = fakeBackend();
      be.addPerson(someone(9, "Bea", 90), [103]);
      be.addPerson(someone(10, "Bee", 91), [203]);
      const host = await renderApp();
      await mergeOnPage(be, host);
      // Faces found in the background: someone new under Bee's old id.
      be.addPerson(someone(10, "Cy", 92), [303]);
      await act(async () => {
        await emit("catalog-changed", null);
      });
      await wait(600);

      await click(undo(host));
      await wait(100);
      expect(be.calls.filter((c) => c.cmd === "unmerge_people")).toHaveLength(1);
      expect(title(host)).toBe("People");
      expect(names(host)).toEqual(["Ana", "Bea", "Cy", "Bee", "Add a name"]);
      expect(status(host)).toBe("Bea and Bee are apart again.");

      // Under another id, with her own photos.
      await click(card(host, "Bee").querySelector(".person-face")!);
      await wait(100);
      expect(title(host)).toBe("Bee");
      expect(gridIds(host)).toEqual([203]);
    });
  });

  test("Check: Leave as is keeps a finding out of the next check; those left are shown on demand and brought back", async () => {
    const be = fakeBackend();
    be.addPerson(checkPerson(9, "Bea", 90), [103]);
    be.addPerson(checkPerson(10, "Bea", 91), [203]);
    be.peopleCheck({
      people: 3,
      faces: 40,
      left: 0,
      // Ana twice in photo 101: a reflection.
      twice: [{ personId: 7, photoId: 101, faces: [checkFace(1, 101, 0.9), checkFace(2, 101, 0.8)], elsewhere: [2], left: false }],
      ageJumps: [],
      // A face of Ana much like Bea, left as is before.
      likeOthers: [{ personId: 7, face: checkFace(3, 201, 0.2), otherId: 9, other: 0.8, near: true, left: true }],
      // Two people called Bea, in a photo together.
      samePeople: [{ personId: 9, otherId: 10, similarity: 0.6, sameName: true, together: 1, left: false }],
    });
    const host = await renderApp();
    await click(sidebarItem(host, "People"));
    await click(byText(host, ".people-bar button", "Check"));
    await wait(100);
    // One check, those left as is included: shown only when asked.
    expect(be.calls.filter((c) => c.cmd === "check_people").map((c) => c.args)).toEqual([{ all: true }]);
    const dialog = host.querySelector(".check-modal")!;
    const sections = () => [...dialog.querySelectorAll(".check-section h3")].map((h) => h.textContent);
    expect(sections()).toEqual(["Twice in one photo 1", "One person under two names? 1"]);
    const cards = () => [...dialog.querySelectorAll<HTMLElement>(".check-card")];
    const buttons = (c: HTMLElement) => [...c.querySelectorAll(".check-card-foot button")].map((b) => b.textContent);
    const foot = (c: HTMLElement) => c.querySelector(".check-card-foot")!.textContent;
    // Together in a photo, the two are not one: nothing to merge, only to leave as is.
    expect(cards().map(buttons)).toEqual([["Leave as is", "Move 1 face out"], ["Leave as is"]]);

    // Leave as is: kept by the catalog, People untouched, Undo on the card.
    const twice = [{ kind: "twice", personId: 7, photoId: 101, faces: [1, 2] }];
    let from = be.calls.length;
    await click(byText(cards()[0], "button", "Leave as is"));
    await wait(100);
    expect(be.calls.slice(from).find((c) => c.cmd === "leave_as_is")!.args).toEqual({ findings: twice, left: true });
    expect(be.cmdsSince(from)).not.toContain("people");
    expect(foot(cards()[0])).toBe("Left as is: Check leaves it out until it changes.Undo");
    from = be.calls.length;
    await click(byText(cards()[0], "button", "Undo"));
    await wait(100);
    expect(be.calls.slice(from).find((c) => c.cmd === "leave_as_is")!.args).toEqual({ findings: twice, left: false });
    expect(buttons(cards()[0])).toEqual(["Leave as is", "Move 1 face out"]);
    from = be.calls.length;
    await click(byText(cards()[1], "button", "Leave as is"));
    await wait(100);
    expect(be.calls.slice(from).find((c) => c.cmd === "leave_as_is")!.args).toEqual({
      findings: [{ kind: "samePerson", personId: 9, otherId: 10 }],
      left: true,
    });

    // Left before: listed on demand with nothing ticked; Bring back puts it in the check again.
    await click(byText(dialog, ".check-summary button", "Show 1 left as is"));
    expect(sections()).toEqual(["Twice in one photo 1", "One person under two names? 1", "Left as is 1"]);
    const left = cards()[2];
    expect([...left.querySelectorAll(".stray")].map((s) => s.classList.contains("on"))).toEqual([false]);
    expect(buttons(left)).toEqual(["Bring back", "Move 0 faces to Bea"]);
    from = be.calls.length;
    await click(byText(left, "button", "Bring back"));
    await wait(100);
    expect(be.calls.slice(from).find((c) => c.cmd === "leave_as_is")!.args).toEqual({
      findings: [{ kind: "likeOther", personId: 7, faceId: 3, otherId: 9 }],
      left: false,
    });
    expect(foot(cards()[2])).toBe("Back in the check.Undo");
    await click(byText(dialog, ".check-summary button", "Hide those left as is"));
    expect(sections()).toEqual(["Twice in one photo 1", "One person under two names? 1"]);

    // Checked again: the face is among the findings, the two people left as is.
    await click(byText(dialog, ".modal-head button", "Check again"));
    await wait(100);
    expect(sections()).toEqual(["Twice in one photo 1", "More like someone else 1"]);
    await click(byText(dialog, ".check-summary button", "Show 1 left as is"));
    expect(cards().map(buttons).at(-1)).toEqual(["Bring back"]);
  });

  test("Find more: the faces near their photos come ticked, and Move puts them in the person", async () => {
    const be = fakeBackend();
    const host = await renderApp();
    await click(sidebarItem(host, "People"));
    await click(host.querySelector(".person-face")!);
    await wait(100);
    expect(title(host)).toBe("Ana");

    await click(byText(host, ".tools button", "Find more…"));
    await wait(100);
    expect(be.calls.filter((c) => c.cmd === "more_faces").map((c) => c.args.personId)).toEqual([7]);
    const dialog = host.querySelector(".strays-modal")!;
    const days = [...dialog.querySelectorAll(".more-day-head")];
    expect(days.map((d) => d.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
    expect(days[0].textContent).toMatch(/near Ana's photos/);
    expect([...dialog.querySelectorAll(".stray")].map((s) => s.classList.contains("on"))).toEqual([true, false]);
    const move = () => byText(dialog, ".modal-foot button", /^Move /);
    expect(move().textContent).toBe("Move 1 face to Ana");

    // A day's header ticks the whole day, and unticks it.
    await click(days[1]);
    expect(move().textContent).toBe("Move 2 faces to Ana");
    await click(days[1]);
    expect(move().textContent).toBe("Move 1 face to Ana");

    await click(move());
    await wait(150);
    expect(be.calls.filter((c) => c.cmd === "reassign_faces").map((c) => c.args)).toEqual([
      { faceIds: [1102], to: { kind: "person", id: 7 } },
    ]);
    expect(host.querySelector(".strays-modal")).toBeNull();
    expect(host.querySelector(".status-left")?.textContent).toBe("1 face moved to Ana.");
    expect(gridIds(host)).toEqual([101, 102, 201, 301]);
  });
});

describe("missing photos", () => {
  test("the Missing view says which are in the bin, and Remove takes them out of the catalog", async () => {
    const be = fakeBackend();
    for (const id of [101, 102, 103]) be.missing.add(id);
    be.inBin.add(101);
    be.inBin.add(102);
    const host = await renderApp();

    await click(sidebarItem(host, "Missing"));
    await wait(100);
    expect(gridIds(host)).toEqual([101, 102, 103]);
    const missingBanner = () => byText(host, ".main > .banner", /weren't where/);
    expect(missingBanner().textContent).toContain("2 of them are in the Trash: deleted, not moved");
    expect(tile(host, 101).querySelector(".badge.in-bin")).not.toBeNull();
    expect(tile(host, 103).querySelector(".badge.in-bin")).toBeNull();
    expect(tile(host, 103).querySelector(".badge.missing")).not.toBeNull();

    // Only those in the bin: asked first, then they leave the grid.
    await click(byText(missingBanner(), "button", /Remove the 2 in the Trash/));
    await wait(100);
    expect(be.calls.filter((c) => c.cmd === "plugin:dialog|message")).toHaveLength(1);
    expect(be.calls.filter((c) => c.cmd === "forget_missing").map((c) => c.args.ids)).toEqual([[101, 102]]);
    expect(gridIds(host)).toEqual([103]);
    expect(missingBanner().textContent).not.toContain("Trash");

    await click(byText(missingBanner(), "button", /Remove it from catalog/));
    await wait(100);
    expect(be.calls.filter((c) => c.cmd === "forget_missing").map((c) => c.args.ids)).toEqual([[101, 102], [103]]);
    expect(gridIds(host)).toEqual([]);
  });

  test("selected missing photos can be removed from the selection bar; photos still on a disk can't", async () => {
    const be = fakeBackend();
    be.missing.add(102);
    const host = await renderApp();
    const remove = () => [...host.querySelectorAll(".selection-bar button")].find((b) => /from\s*catalog/.test(b.textContent ?? ""));

    await click(tile(host, 101));
    expect(remove()).toBeUndefined();
    await click(tile(host, 102), { ctrlKey: true });
    expect(remove()?.textContent?.trim()).toMatch(/^Remove from\s*catalog…$/);
    await click(remove()!);
    await wait(100);
    expect(be.calls.filter((c) => c.cmd === "forget_missing").map((c) => c.args.ids)).toEqual([[102]]);
    expect(gridIds(host)).not.toContain(102);
  });

  test("a photo deleted outside Shoebox since the last scan: the viewer says so and can remove it", async () => {
    const be = fakeBackend();
    be.goneNow.add(102);
    const host = await renderApp();
    // Still listed as on its disk: nothing in the grid tells.
    expect(tile(host, 102).querySelector(".badge.missing")).toBeNull();
    await doubleClick(tile(host, 102));
    await wait(100);
    const note = () => host.querySelector(".gone-note");
    expect(note()?.textContent).toMatch(/Not found where it was/);
    expect(host.querySelector(".locations .pill")?.textContent).toBe("Missing");
    await click(byText(note()!, "button", /Remove from catalog/));
    await wait(100);
    expect(be.calls.filter((c) => c.cmd === "forget_missing").map((c) => c.args.ids)).toEqual([[102]]);
    expect(gridIds(host)).not.toContain(102);
    // A photo still on its disk offers nothing of the sort.
    await doubleClick(tile(host, 101));
    await wait(100);
    expect(note()).toBeNull();
  });
});

describe("private photos", () => {
  const shortcut = () => key(document.body, "L", { ctrlKey: true, shiftKey: true });
  const notice = (host: HTMLElement) => host.querySelector<HTMLElement>(".private-notice");
  /** Ctrl+Shift+L, a password, Open; the warning that follows, read (`warned`: it came). */
  const open = async (host: HTMLElement, password: string) => {
    await shortcut();
    await wait(30);
    const dialog = host.querySelector<HTMLElement>(".private-dialog")!;
    await type(dialog.querySelector<HTMLInputElement>('input[type="password"]')!, password);
    await click(byText(dialog, "button", "Open"));
    await wait(600);
    const warned = notice(host) != null;
    if (warned) await click(byText(notice(host)!, "button", "I understand"));
    return warned;
  };

  test("no trace while locked; every password opens its own space, a decoy an empty one", async () => {
    const be = fakeBackend();
    be.privateIn("correct horse", [101, 102]);
    const host = await renderApp();
    const visible = ALL.filter((id) => id !== 101 && id !== 102);

    // Locked: not in the grid, no Private row, no "Make private".
    expect(gridIds(host)).toEqual(visible);
    expect(host.querySelector(".sidebar-scroll")!.textContent).not.toMatch(/Private/);
    await click(tile(host, 201));
    expect(host.querySelector(".selection-bar")!.textContent).not.toMatch(/private/i);

    // Another password: never refused, an empty space, nothing of the first's.
    await open(host, "decoy password");
    expect(host.querySelector(".private-dialog")).toBeNull();
    expect(gridIds(host)).toEqual(visible);
    expect(sidebarItem(host, "Private").textContent).toMatch(/0$/);
    await shortcut();
    await wait(600);
    expect(host.querySelector(".sidebar-scroll")!.textContent).not.toMatch(/Private/);

    // Its own password: its photos everywhere, and all together in Private.
    await open(host, "correct horse");
    expect(gridIds(host)).toEqual(ALL);
    expect(tile(host, 101).querySelector(".badge.private")).not.toBeNull();
    await click(sidebarItem(host, "Private"));
    await wait(100);
    expect(title(host)).toBe("Private");
    expect(gridIds(host)).toEqual([101, 102]);

    // Open, a photo can be made private: into this space.
    await click(sidebarItem(host, "All photos"));
    await wait(100);
    await click(tile(host, 201));
    await click(byText(host, ".selection-bar button", "Make private"));
    await wait(100);
    expect(be.privateOf("correct horse")).toEqual([101, 102, 201]);
    expect(tile(host, 201).querySelector(".badge.private")).not.toBeNull();

    // Locking: gone from the grid before the photos' next answer comes.
    be.delay("list_photos", 1000);
    await shortcut();
    await wait(30);
    expect(gridIds(host)).toEqual(visible.filter((id) => id !== 201));
    expect(host.querySelector(".sidebar-scroll")!.textContent).not.toMatch(/Private/);
  });

  test("the first photos made private with a password ask for it again", async () => {
    const be = fakeBackend();
    const host = await renderApp();
    await open(host, "brand new one");
    expect(sidebarItem(host, "Private")).toBeTruthy();

    await click(tile(host, 201));
    await click(byText(host, ".selection-bar button", "Make private"));
    await wait(30);
    const dialog = host.querySelector<HTMLElement>(".private-dialog")!;
    expect(dialog.textContent).toMatch(/Type the password again/);
    const box = dialog.querySelector<HTMLInputElement>('input[type="password"]')!;
    await type(box, "brand new on");
    await click(byText(dialog, "button", "Make private"));
    await wait(30);
    expect(dialog.textContent).toMatch(/aren't the same/);
    expect(be.privateOf("brand new one")).toEqual([]);

    await type(box, "brand new one");
    await click(byText(dialog, "button", "Make private"));
    await wait(300);
    expect(host.querySelector(".private-dialog")).toBeNull();
    expect(be.privateOf("brand new one")).toEqual([201]);
    expect(tile(host, 201).querySelector(".badge.private")).not.toBeNull();
  });
});

describe("naming a private space", () => {
  const shortcut = () => key(document.body, "L", { ctrlKey: true, shiftKey: true });
  const open = async (host: HTMLElement, password: string) => {
    await shortcut();
    await wait(30);
    const dialog = host.querySelector<HTMLElement>(".private-dialog")!;
    await type(dialog.querySelector<HTMLInputElement>('input[type="password"]')!, password);
    await click(byText(dialog, "button", "Open"));
    await wait(600);
    const notice = host.querySelector<HTMLElement>(".private-notice");
    if (notice) await click(byText(notice, "button", "I understand"));
  };
  const lock = async () => {
    await shortcut();
    await wait(600);
  };

  test("named from the Private view's title: shown next to Private while its password has it open", async () => {
    const be = fakeBackend();
    be.privateIn("correct horse", [101, 102]);
    const host = await renderApp();
    await open(host, "correct horse");
    await click(sidebarItem(host, "Private"));
    await wait(100);
    expect(title(host)).toBe("Private");

    await click(host.querySelector(".toolbar .title-name")!);
    const box = host.querySelector<HTMLInputElement>(".title-name-input")!;
    await type(box, "Family");
    await key(box, "Enter");
    await wait(100);
    expect(be.calls.filter((c) => c.cmd === "private_rename").map((c) => c.args.name)).toEqual(["Family"]);
    expect(title(host)).toBe("Private · Family");
    expect(sidebarItem(host, "Private").textContent).toMatch(/^Private · Family/);

    // Escape leaves it as it was.
    await click(host.querySelector(".toolbar .title-name")!);
    const again = host.querySelector<HTMLInputElement>(".title-name-input")!;
    await type(again, "Oops");
    await key(again, "Escape");
    await wait(100);
    expect(title(host)).toBe("Private · Family");
    expect(be.calls.filter((c) => c.cmd === "private_rename")).toHaveLength(1);

    // Another password: not its name. Its own again: named.
    await lock();
    expect(host.querySelector(".sidebar-scroll")!.textContent).not.toMatch(/Family/);
    await open(host, "decoy password");
    expect(sidebarItem(host, "Private").textContent).not.toMatch(/Family/);
    await lock();
    await open(host, "correct horse");
    expect(sidebarItem(host, "Private").textContent).toMatch(/^Private · Family/);
  });

  test("renamed from its sidebar row too, in place: right-click > Rename, or F2", async () => {
    const be = fakeBackend();
    be.privateIn("correct horse", [101, 102]);
    const host = await renderApp();
    await open(host, "correct horse");
    const row = () => sidebarItem(host, "Private");
    const box = () => host.querySelector<HTMLInputElement>(".sidebar-scroll input.rename")!;

    await act(async () => {
      row().dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 90 }));
    });
    await click(byText(host, ".folder-menu button", /^Name this private space/));
    await type(box(), "Family");
    await key(box(), "Enter");
    await wait(100);
    expect(row().textContent).toMatch(/^Private · Family/);

    // F2: the name to change; Escape leaves it.
    await key(row(), "F2");
    expect(box().value).toBe("Family");
    await type(box(), "Oops");
    await key(box(), "Escape");
    await wait(100);
    expect(row().textContent).toMatch(/^Private · Family/);
    expect(be.calls.filter((c) => c.cmd === "private_rename").map((c) => c.args.name)).toEqual(["Family"]);
  });
});

describe("the warning when a password opens private photos", () => {
  const shortcut = () => key(document.body, "L", { ctrlKey: true, shiftKey: true });
  const notice = (host: HTMLElement) => host.querySelector<HTMLElement>(".private-notice");
  const typeIn = async (host: HTMLElement, password: string) => {
    const dialog = host.querySelector<HTMLElement>(".private-dialog")!;
    await type(dialog.querySelector<HTMLInputElement>('input[type="password"]')!, password);
    await click(byText(dialog, "button", "Open"));
    await wait(600);
  };

  test("always for an empty space, for one with photos until Don't show again", async () => {
    const be = fakeBackend();
    be.privateIn("correct horse", [101, 102]);
    const host = await renderApp();

    // A password with no photos: what it can't undo, and a way back in case of a typo.
    await shortcut();
    await wait(30);
    await typeIn(host, "correct hrose");
    expect(notice(host)!.textContent).toMatch(/This password has no private photos/);
    expect(notice(host)!.textContent).toMatch(/can't be recovered/);
    expect(notice(host)!.textContent).toMatch(/Every password opens its own space/);
    expect(notice(host)!.textContent).toMatch(/photo files aren't locked/);
    await click(byText(notice(host)!, "button", "Try another password"));
    await wait(100);
    expect(notice(host)).toBeNull();
    expect(be.calls.filter((c) => c.cmd === "private_lock")).toHaveLength(1);
    expect(host.querySelector(".private-dialog")).not.toBeNull();
    expect(gridIds(host)).toEqual(ALL.filter((id) => id !== 101 && id !== 102));

    // A password with photos: warned too, no way back offered; turned off here.
    await typeIn(host, "correct horse");
    expect(gridIds(host)).toEqual(ALL);
    expect(notice(host)!.textContent).toMatch(/About private passwords/);
    expect(byText(notice(host)!, "button", "I understand")).toBeTruthy();
    expect([...notice(host)!.querySelectorAll("button")].map((b) => b.textContent)).not.toContain("Try another password");
    await click(byText(notice(host)!, "label", /Don't show this again/).querySelector("input")!);
    await click(byText(notice(host)!, "button", "I understand"));
    await wait(100);
    expect(notice(host)).toBeNull();
    expect(be.calls.filter((c) => c.cmd === "save_settings").at(-1)?.args.settings).toMatchObject({
      privateWarning: false,
      privateLockMinutes: 5,
    });

    // Off: not again for a password with photos...
    await shortcut();
    await wait(300);
    await shortcut();
    await wait(30);
    await typeIn(host, "correct horse");
    expect(notice(host)).toBeNull();
    expect(gridIds(host)).toEqual(ALL);

    // ...but always for an empty space, new or not.
    await shortcut();
    await wait(300);
    await shortcut();
    await wait(30);
    await typeIn(host, "decoy password");
    expect(notice(host)!.textContent).toMatch(/This password has no private photos/);

    // Locking (here, by the shortcut) takes the warning away with the space.
    await shortcut();
    await wait(300);
    expect(notice(host)).toBeNull();
    expect(gridIds(host)).toEqual(ALL.filter((id) => id !== 101 && id !== 102));
  });
});

describe("the Private filter", () => {
  test("only while private photos are open: private or not, cleared on locking", async () => {
    const be = fakeBackend();
    be.privateIn("correct horse", [101, 102]);
    const host = await renderApp();
    const chips = () => [...host.querySelectorAll(".filter-chip")].map((c) => c.textContent?.trim());
    expect(chips()).not.toContain("Private");

    await key(document.body, "L", { ctrlKey: true, shiftKey: true });
    await wait(30);
    const dialog = host.querySelector<HTMLElement>(".private-dialog")!;
    await type(dialog.querySelector<HTMLInputElement>('input[type="password"]')!, "correct horse");
    await click(byText(dialog, "button", "Open"));
    await wait(600);
    await click(byText(host, ".private-notice button", "I understand"));
    expect(chips()).toContain("Private");

    await click(byText(host, ".filter-chip", "Private"));
    const row = byText(host, ".filter-panel label", /^Private/);
    await click(row.querySelector("input")!);
    await wait(300);
    expect(gridIds(host)).toEqual([101, 102]);

    // Locked: the filter goes with the private photos.
    await key(document.body, "L", { ctrlKey: true, shiftKey: true });
    await wait(600);
    expect(chips()).not.toContain("Private");
    expect(gridIds(host)).toEqual(ALL.filter((id) => id !== 101 && id !== 102));
    expect(be.calls.filter((c) => c.cmd === "list_photos").at(-1)?.args.filters).toMatchObject({ private: [] });
  });
});

describe("Argentum's marks", () => {
  const badge = (host: HTMLElement, id: number) => tile(host, id).querySelector(".edit-badge")?.getAttribute("title");
  const chips = (host: HTMLElement) => [...host.querySelectorAll(".filter-chip")].map((c) => c.textContent?.trim());
  const focusBack = async () => {
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await wait(100);
  };

  test("an edited photo shows its mark, and the Edits filter is offered once some photo is edited", async () => {
    const be = fakeBackend();
    let host = await renderApp();
    expect(chips(host)).not.toContain("Edits");
    expect(badge(host, 101)).toBeUndefined();

    be.edited.set(101, 1);
    be.edited.set(102, 2);
    host = await renderApp();
    expect(badge(host, 101)).toBe("Edited in Argentum");
    expect(badge(host, 102)).toBe("Edited in Argentum, with a film look");
    expect(badge(host, 103)).toBeUndefined();

    await click(byText(host, ".filter-chip", "Edits"));
    await click(byText(host, ".filter-panel label", /^Film look/).querySelector("input")!);
    await wait(300);
    expect(gridIds(host)).toEqual([102]);
    await click(byText(host, ".filter-panel label", /^Edited/).querySelector("input")!);
    await wait(300);
    expect(gridIds(host)).toEqual([101, 102]);
  });

  test("an edited photo opens as Argentum rendered it; Original, or \\, shows the photo's own", async () => {
    const be = fakeBackend();
    be.edited.set(101, 1);
    be.rendered.set(101, "00000000000000aa");
    const host = await renderApp();
    await doubleClick(tile(host, 101));
    await wait(100);
    const shown = () => viewer(host)!.querySelector(".viewer-img")!.getAttribute("src");
    const picked = () => viewer(host)!.querySelector(".view-switch button.on")?.textContent;
    expect(shown()).toMatch(/\/preview\/101\?r=/); // as everywhere: its edit
    const versions = [...viewer(host)!.querySelectorAll(".view-switch button")].map((b) => b.textContent);
    expect(versions).toEqual(["Original", "Edited"]);
    expect(picked()).toBe("Edited");

    await click(byText(viewer(host)!, ".view-switch button", "Original"));
    expect(shown()).toMatch(/\/original\/101\?r=/);
    expect(viewer(host)).not.toBeNull(); // the switch doesn't close the viewer
    await key(viewer(host)!, "\\");
    expect(shown()).toMatch(/\/edited\/101\/00000000000000aa\?r=\d+$/);
    expect(picked()).toBe("Edited");

    // A photo not edited has nothing to switch.
    await key(viewer(host)!, "ArrowRight");
    await wait(100);
    expect(viewer(host)!.querySelector(".view-switch")).toBeNull();
  });

  test("a version rendered again under its own name is asked for again, not taken from the cache", async () => {
    const be = fakeBackend();
    be.edited.set(101, 1);
    be.rendered.set(101, "00000000000000aa");
    const host = await renderApp();
    await doubleClick(tile(host, 101));
    await wait(100);
    const shown = () => viewer(host)!.querySelector(".viewer-img")!.getAttribute("src")!;
    await click(byText(viewer(host)!, ".view-switch button", "Original"));
    await click(byText(viewer(host)!, ".view-switch button", "Edited"));
    const before = shown();
    expect(before).toMatch(/\/edited\/101\/00000000000000aa\?r=\d+$/);
    const rev = Number(before.split("?r=")[1]);
    // Argentum made it again (Render again, a new rule): same version, the photo's next revision.
    await act(async () => {
      await emit("edits-progress", { done: 1, total: 1, changed: 1, finished: false, photos: [{ id: 101, rev: rev + 1, w: 300, h: 200 }] });
    });
    await wait(50);
    expect(shown()).toBe(before.replace(`?r=${rev}`, `?r=${rev + 1}`));
  });

  test("an edit Argentum hasn't rendered says why it doesn't show yet", async () => {
    const be = fakeBackend();
    be.edited.set(101, 1);
    be.renders("outdated");
    const host = await renderApp();
    await doubleClick(tile(host, 101));
    await wait(100);
    expect(viewer(host)!.querySelector(".view-switch")).toBeNull();
    expect(viewer(host)!.querySelector(".loc-edit-note")?.textContent).toBe("Update Argentum to show edits");
  });

  test("Stop holds through a look at a photo, which offers to start rendering again", async () => {
    const be = fakeBackend();
    be.edited.set(101, 1);
    const host = await renderApp();
    await act(async () => {
      await emit("edits-progress", { done: 0, total: 8, changed: 0, finished: false });
    });
    await wait(50);
    await click(byText(host, ".statusbar button", /Stop/));
    await wait(50);
    const asked = (cmd: string) => be.calls.filter((c) => c.cmd === cmd).length;
    expect(asked("cancel_edit_renders")).toBe(1);

    await doubleClick(tile(host, 101));
    await wait(100);
    const note = () => viewer(host)!.querySelector(".loc-edit-note")!;
    expect(note().textContent).toMatch(/^Rendering edits is stopped/);
    expect(asked("start_edit_renders")).toBe(0);
    await click(byText(note(), "button", "Render now"));
    await wait(50);
    expect(asked("start_edit_renders")).toBe(1);
    expect(note().textContent).toBe("Argentum is rendering the edit…");
  });

  test("Render again in a photo's details has Argentum render its edits anew, or says why it can't", async () => {
    const be = fakeBackend();
    be.edited.set(101, 1);
    be.rendered.set(101, "00000000000000aa");
    be.edited.set(102, 1); // not rendered yet: nothing to render again
    const host = await renderApp();
    await doubleClick(tile(host, 101));
    await wait(100);
    const again = () => be.calls.filter((c) => c.cmd === "render_edits_again").map((c) => c.args.photos);
    await click(byText(viewer(host)!, ".loc-edit button", /Render again/));
    await wait(50);
    expect(again()).toEqual([[101]]);
    expect(viewer(host)!.querySelector(".viewer-hint")!.textContent).toMatch(/^Argentum is rendering this photo's edits again/);

    be.renders("outdated");
    await click(byText(viewer(host)!, ".loc-edit button", /Render again/));
    await wait(50);
    expect(again(), "not asked of an Argentum that can't").toEqual([[101]]);
    expect(viewer(host)!.querySelector(".viewer-hint")!.textContent).toMatch(/^Update Argentum to render edits/);

    await key(viewer(host)!, "ArrowRight");
    await wait(100);
    expect(viewer(host)!.querySelector(".loc-edit")).toBeTruthy();
    expect(viewer(host)!.querySelector(".loc-edit button")).toBeNull();
  });

  test("Render again in Settings has Argentum render the edited photos shown anew", async () => {
    const be = fakeBackend();
    be.edited.set(101, 1);
    const host = await renderApp();
    await click(byText(host, ".nav-item", /Settings/));
    await wait(100);
    const row = () => byText(host, ".modal.settings .argentum-update", /Render the edited photos shown again/);
    await click(byText(row(), "button", "Render again"));
    await wait(50);
    expect(be.calls.filter((c) => c.cmd === "render_edits_again").map((c) => c.args.photos)).toEqual([null]);
    const said = byText(host, ".modal.settings .argentum-update", /rendering the edited photos shown again/);
    expect(byText(said, "button", "Render again").matches(":disabled")).toBe(true);
  });

  test("two copies of a photo, each with an edit of its own, are two versions told apart by disk", () => {
    const edit = (version: string, copy: string | null = null) => ({ copy, film: false, version, waiting: false, error: null });
    const files = [
      { id: 1, volumeLabel: "Trips", edits: [edit("aaaaaaaaaaaaaaaa"), edit("cccccccccccccccc", "a1b2c3")] },
      { id: 2, volumeLabel: "Backup", edits: [edit("bbbbbbbbbbbbbbbb"), edit("cccccccccccccccc", "a1b2c3")] },
    ];
    expect(editedVersions(files).map((v) => v.label)).toEqual(["Edited · Trips", "Edited · Backup", "Copy"]);
  });

  test("back from Argentum, the photos handed to it are looked at again, and the grid reloads only on a change", async () => {
    const be = fakeBackend();
    const host = await renderApp();
    const checks = () => be.calls.filter((c) => c.cmd === "check_argentum_edits").length;
    await focusBack();
    expect(checks()).toBe(0); // nothing handed to Argentum yet

    await click(tile(host, 101));
    await wait(30);
    await click(byText(host, ".selection-bar button", "Edit in Argentum"));
    await wait(30);
    be.editInArgentum(101, 2);
    await focusBack();
    await wait(700); // the window reloads a moment after the catalog changed
    expect(checks()).toBe(1);
    expect(badge(host, 101)).toBe("Edited in Argentum, with a film look");

    // Back again with nothing changed: only the look, nothing reloads.
    const from = be.calls.length;
    await focusBack();
    await wait(700);
    expect(be.cmdsSince(from)).toEqual(["check_argentum_edits"]);
  });

  test("only the edits shown are rendered: the viewer's photo first, then the view's in the grid's order", async () => {
    const be = fakeBackend();
    for (const id of [103, 101, 203, 201]) be.edited.set(id, 1);
    const host = await renderApp();
    await wait(100);
    const asked = () => be.calls.filter((c) => c.cmd === "show_edits").map((c) => c.args);
    expect(asked()).toEqual([{ folder: null, photos: [101, 103, 201, 203] }]);

    // A source: its own sidecars are read, and its edits replace the last view's.
    await click(sidebarItem(host, "Slow"));
    await wait(100);
    expect(asked().at(-1)).toEqual({ folder: { kind: "root", id: 10 }, photos: [101, 103] });
    await choose(sortSelect(host), "newest");
    await wait(100);
    expect(asked().at(-1)).toEqual({ folder: null, photos: [103, 101] }); // read once
    await click(sidebarItem(host, "Fast"));
    await wait(100);
    expect(asked().at(-1)).toEqual({ folder: { kind: "root", id: 20 }, photos: [203, 201] });

    await doubleClick(tile(host, 201));
    await wait(100);
    expect(asked().at(-1)).toEqual({ folder: null, photos: [201, 203] });
    await key(viewer(host)!, "ArrowLeft"); // 202: not edited, nothing of its own to render
    await wait(100);
    expect(asked().at(-1)).toEqual({ folder: null, photos: [203, 201] });
    const n = asked().length;
    await key(viewer(host)!, "ArrowLeft"); // 203, already first
    await wait(100);
    expect(asked().length).toBe(n);
  });
});

describe("a source whose photos live somewhere else now", () => {
  const found = { rootId: 30, path: "C:\\Photos\\Trip", disk: "New laptop (C:)", checked: 4, found: 4, problem: null };

  const question = (host: HTMLElement) => host.querySelector<HTMLElement>(".repoint-modal");
  const answer = async (host: HTMLElement, button: "Use it" | "Not now") => {
    await click(byText(question(host)!, "button", button));
    await wait(300);
  };
  const repointed = (be: FakeBackend) => be.calls.filter((c) => c.cmd === "repoint_folder").map((c) => c.args);
  const offered = (host: HTMLElement) => host.querySelectorAll<HTMLButtonElement>(".sidebar-scroll .found-elsewhere");

  test("found at the same path on a disk plugged in: Shoebox asks by itself, and Use it points it there", async () => {
    const be = fakeBackend();
    be.elsewhere.set(30, { ...found, checked: 2, found: 2 }); // a sample of its 4 photos
    const host = await renderApp();
    await wait(300);
    const q = question(host)!;
    expect(q.querySelector("h2")!.textContent!.trim()).toBe("Trip is on New laptop (C:) now");
    expect(q.querySelector(".lead")!.textContent).toMatch(/^It looks like its disk was replaced/);
    expect(q.querySelector(".repoint-place.was")!.textContent).toContain("Not plugged in");
    expect(q.querySelector(".repoint-place.now")!.textContent).toContain("C:\\Photos\\Trip");
    expect(q.querySelector(".repoint-check")!.textContent).toBe(
      "Checked 2 of its 4 photos, spread across the folder: all there, unchanged.",
    );
    expect(repointed(be)).toEqual([]);

    await answer(host, "Use it");
    expect(question(host)).toBeNull();
    expect(repointed(be)).toEqual([{ rootId: 30, path: "C:\\Photos\\Trip" }]);
    expect(offered(host)).toHaveLength(0);
  });

  test("after Not now it isn't asked again; its button still offers it, asking first", async () => {
    const be = fakeBackend();
    be.elsewhere.set(30, found);
    const host = await renderApp();
    await wait(300);
    await answer(host, "Not now");
    expect(question(host)).toBeNull();
    expect(repointed(be)).toEqual([]);
    expect(sidebarItem(host, "Trip").title).toContain("Found at C:\\Photos\\Trip on New laptop (C:)");
    expect(localStorage.getItem("shoebox.repointDeclined")).toContain("30|C:\\\\Photos\\\\Trip");

    // Disks come and go: not asked again.
    await act(async () => {
      await emit("volumes-changed", null);
    });
    await wait(300);
    expect(question(host)).toBeNull();

    await click(offered(host)[0]);
    await wait(300);
    expect(repointed(be)).toEqual([]);
    await answer(host, "Use it");
    expect(repointed(be)).toEqual([{ rootId: 30, path: "C:\\Photos\\Trip" }]);
    expect(offered(host)).toHaveLength(0);
  });

  test("its menu offers the place found, and choosing a folder that isn't it changes nothing", async () => {
    const be = fakeBackend();
    be.elsewhere.set(30, found);
    const host = await renderApp();
    await wait(300);
    await answer(host, "Not now");
    const row = sidebarItem(host, "Trip");
    row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 10, clientY: 10 }));
    await wait(30);
    const menu = host.querySelector<HTMLElement>(".folder-menu")!;
    expect(byText(menu, "button", "Use the one on New laptop (C:)")).toBeTruthy();
    expect(byText(menu, "button", "Point to its new place…")).toBeTruthy();
    // A source that is here has neither.
    await key(menu, "Escape");
    sidebarItem(host, "Fast").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 10, clientY: 10 }));
    await wait(30);
    expect(host.querySelector(".folder-menu")!.textContent).not.toMatch(/Point to its new place|Use the one/);
    expect(repointed(be)).toEqual([]);
  });
});

describe("editing in Argentum", () => {
  const asked = (be: FakeBackend) => be.calls.filter((c) => c.cmd === "open_in_argentum").map((c) => c.args.photoId);
  const status = (host: HTMLElement) => host.querySelector(".statusbar .status-left")?.textContent;
  const rightClick = async (host: HTMLElement, id: number) => {
    await act(async () => {
      tile(host, id).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 40 }));
    });
    await wait(30);
    return host.querySelector<HTMLElement>(".folder-menu")!;
  };

  test("one photo opens from the selection bar and with E, and says so", async () => {
    const be = fakeBackend();
    const host = await renderApp();
    await click(tile(host, 101));
    await wait(30);
    await click(byText(host, ".selection-bar button", "Edit in Argentum"));
    await wait(30);
    expect(asked(be)).toEqual([101]);
    expect(status(host)).toBe("Opening IMG_101.CR3 in Argentum…");
    await key(scroller(host), "e");
    await wait(30);
    expect(asked(be)).toEqual([101, 101]);
  });

  test("several photos: nothing is opened, and the window says why", async () => {
    const be = fakeBackend();
    const host = await renderApp();
    await click(tile(host, 101));
    await click(tile(host, 201), { ctrlKey: true });
    await wait(30);
    expect(host.querySelector(".selection-bar")!.textContent).not.toMatch(/Argentum/);
    await key(scroller(host), "e");
    await wait(30);
    expect(asked(be)).toEqual([]);
    expect(status(host)).toBe("Argentum opens one photo at a time: select just one.");
  });

  test("right-click selects the photo; its menu edits it, and leaves one out of a selection", async () => {
    const be = fakeBackend();
    const host = await renderApp();
    const menu = await rightClick(host, 102);
    expect(tile(host, 102).classList).toContain("is-selected");
    expect([...menu.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Edit in Argentum E", "Tag… T", "Move to… M"]);
    await click(byText(menu, "button", /Edit in Argentum/));
    await wait(30);
    expect(asked(be)).toEqual([102]);
    expect(host.querySelector(".folder-menu")).toBeNull();

    await click(tile(host, 201), { ctrlKey: true });
    await wait(30);
    expect(byText(await rightClick(host, 102), "button", /Edit in Argentum/).matches(":disabled")).toBe(true);
    await key(host.querySelector(".folder-menu")!, "Escape");
    await wait(30);
    expect(host.querySelector(".folder-menu")).toBeNull();
    expect(asked(be)).toEqual([102]);
  });

  test("the viewer opens the photo shown, and names the disk to plug in", async () => {
    const be = fakeBackend();
    be.unplugged.set(202, "Trips 2");
    const host = await renderApp();
    await doubleClick(tile(host, 201));
    await wait(100);
    await click(viewer(host)!.querySelector(".edit-pill")!);
    await wait(30);
    expect(asked(be)).toEqual([201]);
    expect(viewer(host)!.querySelector(".viewer-hint")!.textContent).toBe("Opening IMG_201.CR3 in Argentum…");
    expect(viewer(host)).toBeTruthy();

    await key(window as unknown as Element, "ArrowRight");
    await wait(100);
    await key(window as unknown as Element, "e");
    await wait(30);
    expect(asked(be)).toEqual([201, 202]);
    expect(viewer(host)!.querySelector(".viewer-hint")!.textContent).toBe("Plug in Trips 2 to edit this photo.");
  });

  test("a photo whose disk is unplugged can't be opened from anywhere", async () => {
    const be = fakeBackend();
    be.unplugged.set(101, "Trips 2");
    const host = await renderApp();
    await click(tile(host, 101));
    await wait(30);
    const bar = byText(host, ".selection-bar button", "Edit in Argentum");
    expect(bar.matches(":disabled")).toBe(true);
    expect(bar.title).toBe("Its disk isn't plugged in");
    const item = byText(await rightClick(host, 101), "button", /Edit in Argentum/);
    expect(item.matches(":disabled")).toBe(true);
    await key(host.querySelector(".folder-menu")!, "Escape");
    await wait(30);

    await doubleClick(tile(host, 101));
    await wait(100);
    const pill = viewer(host)!.querySelector<HTMLElement>(".edit-pill")!;
    expect(pill.getAttribute("aria-disabled")).toBe("true");
    await click(pill);
    await wait(30);
    expect(viewer(host), "pressing it keeps the viewer open").toBeTruthy();
    expect(viewer(host)!.querySelector(".viewer-hint")!.textContent).toBe("Plug in Trips 2 to edit this photo.");
  });

  test("not on this computer: Shoebox asks, remembers where it is and opens the photo", async () => {
    const be = fakeBackend();
    be.noArgentum();
    const host = await renderApp();
    await doubleClick(tile(host, 201));
    await wait(100);
    await key(window as unknown as Element, "e");
    await wait(30);
    const dialog = () => host.querySelector<HTMLElement>(".argentum-modal");
    expect(dialog()!.textContent).toMatch(/Argentum isn't on this computer/);

    // Keys are the dialog's: Escape closes it, not the viewer behind it.
    await key(window as unknown as Element, "Escape");
    await wait(30);
    expect(dialog()).toBeNull();
    expect(viewer(host)).toBeTruthy();

    await key(window as unknown as Element, "e");
    await wait(30);
    be.pick("C:\Tools\notepad.exe");
    await click(byText(dialog()!, "button", "Find it…"));
    await wait(30);
    expect(dialog()!.textContent).toMatch(/That isn't Argentum/);
    expect(be.calls.some((c) => c.cmd === "save_settings")).toBe(false);

    be.pick("E:\Portable\Argentum.exe");
    await click(byText(dialog()!, "button", "Find it…"));
    await wait(60);
    expect(dialog()).toBeNull();
    const saved = be.calls.filter((c) => c.cmd === "save_settings").map((c) => (c.args.settings as { argentumPath: string }).argentumPath);
    expect(saved).toEqual(["E:\Portable\Argentum.exe"]);
    expect(asked(be)).toEqual([201, 201, 201]);
    expect(viewer(host)!.querySelector(".viewer-hint")!.textContent).toBe("Opening IMG_201.CR3 in Argentum…");
  });

  test("Get Argentum opens its page, and nothing else", async () => {
    const be = fakeBackend();
    be.noArgentum();
    const host = await renderApp();
    await click(tile(host, 101));
    await key(scroller(host), "e");
    await wait(30);
    await click(byText(host, ".argentum-modal button", "Get Argentum"));
    await wait(30);
    expect(be.calls.filter((c) => c.cmd === "open_argentum_page")).toHaveLength(1);
    expect(host.querySelector(".argentum-modal")).toBeTruthy();
  });
});
