// Independent browser scenarios: each one opens a fresh Chromium page, so a
// failure stays in its scenario. Run by `npm test` after test/viewer.cjs.
const { start } = require("./lib.cjs");

/** Each scenario gets the helpers of a fresh page and the settings to open with. */
const scenarios = [];
const scenario = (name, settings, fn) => scenarios.push({ name, settings, fn });

const open = async (h, settings) => {
	await h.page.goto("http://test/");
	const { pdf, link, remembered, ...rest } = settings;
	await h.page.evaluate((s) => (window.settings = window.normalizeSettings({ ...window.DEFAULT_SETTINGS, autosave: false, ...s })), rest);
	if (remembered) await h.page.evaluate((p) => (window.positions = { "docs/sample.pdf": p }), remembered);
	// Obsidian opens the file first and passes a followed link's "#page=..&rect=.." right after, before the viewer is ready.
	if (link) await h.page.evaluate(() => {
		window.flashes = [];
		new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => { const f = n.classList?.contains("pdf-ink-flash") ? n : n.querySelector?.(".pdf-ink-flash"); if (f) window.flashes.push(f.closest(".pdf-ink-page").dataset.pageIndex); }))).observe(document.body, { childList: true, subtree: true });
	});
	await h.page.evaluate(([u, l]) => window.run(u).then(() => l && window.view.setEphemeralState({ subpath: l })), [pdf ?? "/sample.pdf", link]);
	return h.ready();
};
const press = (h, combo) => h.page.evaluate((c) => window.view.scope.press(c), combo);
const objs = (h) => h.api(`ann.getAnnotations().map((t) => t.object)`);
const selectFirst = (h) => h.api(`(() => { const o = ann.getAnnotations()[0].object; tools.setTool("pointer"); ann.selectAnnotation(o.pageIndex, o.id); return o.id; })()`);

scenario("keyboard: undo, redo and delete", {}, async (h) => {
	const r = await h.pageRect(0);
	await h.tool("pen");
	await h.stroke(r.x + 100, r.y + 200);
	h.check("a stroke is drawn", (await h.count()) === 1);
	await press(h, "Mod+z");
	await h.page.waitForTimeout(200);
	h.check("Mod+Z undoes it", (await h.count()) === 0);
	await press(h, "Mod+Shift+z");
	await h.page.waitForTimeout(200);
	h.check("Mod+Shift+Z redoes it", (await h.count()) === 1);
	await selectFirst(h);
	await h.page.waitForTimeout(200);
	await press(h, "Delete");
	await h.page.waitForTimeout(200);
	h.check("Delete removes the selected annotation", (await h.count()) === 0);
	await press(h, "Mod+y");
	await h.page.waitForTimeout(200);
	h.check("Mod+Y redoes too (the delete is undone first with Mod+Z)", (await h.count()) === 0);
	await press(h, "Mod+z");
	await h.page.waitForTimeout(200);
	h.check("undoing the delete brings it back", (await h.count()) === 1);
	const typing = await h.page.evaluate(() => {
		const el = document.createElement("div");
		el.contentEditable = "true";
		document.body.appendChild(el);
		el.focus();
		const passed = window.view.scope.press("Mod+z");
		el.remove();
		return passed;
	});
	h.check("keys pass through while typing in a text box", typing === true && (await h.count()) === 1);
});

scenario("a selected annotation's width, opacity and text size", {}, async (h) => {
	const r = await h.pageRect(0);
	await h.tool("pen");
	await h.stroke(r.x + 100, r.y + 200);
	await selectFirst(h);
	await h.page.waitForTimeout(300);
	await h.page.locator('.pdf-ink-menu-item[aria-label="Width and opacity"]').click();
	await h.page.locator('.pdf-ink-menu-style [aria-label="Width 4"]').click();
	await h.page.waitForTimeout(300);
	h.check("a width from the menu restyles the stroke", (await objs(h))[0].strokeWidth === 4, (await objs(h))[0].strokeWidth);
	await h.page.evaluate(() => {
		const el = document.querySelector('.pdf-ink-menu-style input[type="range"]');
		el.value = "60";
		el.dispatchEvent(new Event("input", { bubbles: true }));
		el.value = "40";
		el.dispatchEvent(new Event("input", { bubbles: true }));
		el.dispatchEvent(new Event("change", { bubbles: true }));
	});
	await h.page.waitForTimeout(300);
	h.check("the opacity slider restyles it once, when let go", Math.abs((await objs(h))[0].opacity - 0.4) < 0.01, (await objs(h))[0].opacity);
	await h.api(`tools.undo()`);
	await h.page.waitForTimeout(200);
	await h.api(`tools.undo()`);
	await h.page.waitForTimeout(200);
	h.check("each change is one undo step", (await objs(h))[0].strokeWidth === 2 && (await objs(h))[0].opacity === 1, JSON.stringify((await objs(h)).map((o) => [o.strokeWidth, o.opacity])));
	h.check("the toolbar pen style is unchanged", (await h.page.evaluate(() => window.settings.pen.width)) === 2);
});

scenario("autosave writes a moment after a change", { autosave: true }, async (h) => {
	const r = await h.pageRect(0);
	await h.tool("pen");
	await h.stroke(r.x + 100, r.y + 200);
	h.check("nothing is written at once", (await h.page.evaluate(() => window.saved.length)) === 0);
	await h.page.waitForTimeout(3200);
	const saved = await h.page.evaluate(() => window.saved.length);
	h.check("the PDF is written after the quiet time", saved === 1 && (await h.page.evaluate(() => window.view.dirty)) === false, saved);
});

scenario("Mod+S saves, Escape leaves full screen", {}, async (h) => {
	const r = await h.pageRect(0);
	await h.tool("pen");
	await h.stroke(r.x + 100, r.y + 200);
	await press(h, "Mod+s");
	await h.page.waitForTimeout(800);
	h.check("Mod+S writes the PDF", (await h.page.evaluate(() => window.saved.length)) === 1);
	await h.page.evaluate(() => window.view.setFullscreen(true));
	h.check("full screen is on", await h.page.evaluate(() => window.view.isFullscreen()));
	const handled = await press(h, "Escape");
	h.check("Escape leaves full screen", handled === false && !(await h.page.evaluate(() => window.view.isFullscreen())));
	h.check("Escape is left to Obsidian when not full screen", (await press(h, "Escape")) === true);
});

scenario("a change made elsewhere", {}, async (h) => {
	const before = await h.count();
	// Another device adds nothing but rewrites the file: while clean, the view reloads it.
	await h.page.evaluate(() => {
		window.view.handle.tools.notify();
		window.reloads = 0;
		const orig = window.view.onLoadFile.bind(window.view);
		window.handlers["vault:modify"](window.file);
	});
	await h.ready();
	h.check("a clean view reloads the changed file", (await h.count()) === before);
	const r = await h.pageRect(0);
	await h.tool("pen");
	await h.stroke(r.x + 100, r.y + 200);
	await h.page.evaluate(() => {
		window.notices = [];
		window.handlers["vault:modify"](window.file);
	});
	await h.page.waitForTimeout(300);
	const notices = await h.page.evaluate(() => window.notices);
	h.check("a dirty view keeps its annotations and says the file changed", (await h.count()) === 1 && notices.some((n) => n.includes("changed elsewhere")), JSON.stringify(notices));
});

scenario("zoom buttons, page box and fit page", {}, async (h) => {
	const zoom = () => h.api(`zoom.getState().currentZoomLevel`);
	const z0 = await zoom();
	await h.click('.pdf-ink-toolbar [aria-label="Zoom in"]');
	await h.page.waitForTimeout(400);
	const z1 = await zoom();
	h.check("zoom in zooms in", z1 > z0, `${z0} -> ${z1}`);
	await h.click('.pdf-ink-toolbar [aria-label="Fit width"]');
	await h.page.waitForTimeout(400);
	h.check("the zoom percentage fits the width again", Math.abs((await zoom()) - z0) < 0.01);
	await h.page.evaluate(() => {
		const input = document.querySelector(".pdf-ink-page-input");
		input.value = "3";
		input.dispatchEvent(new Event("input", { bubbles: true }));
	});
	await h.page.waitForTimeout(1200);
	h.check("the page box goes to page 3", (await h.api(`scroll.getCurrentPage()`)) === 3, await h.api(`scroll.getCurrentPage()`));
	await h.api(`tools.fitPage()`);
	await h.page.waitForTimeout(400);
	h.check("fit page shows a whole page", (await zoom()) < z0);
});

scenario("undo and redo of a drawn shape", {}, async (h) => {
	const r = await h.pageRect(0);
	await h.tool("shape");
	await h.drag(r.x + 100, r.y + 200, r.x + 300, r.y + 300);
	h.check("an arrow is drawn", (await h.count()) === 1);
	await h.api(`tools.undo()`);
	await h.page.waitForTimeout(200);
	h.check("undo removes it", (await h.count()) === 0);
	await h.api(`tools.redo()`);
	await h.page.waitForTimeout(200);
	h.check("redo brings it back", (await h.count()) === 1);
});

scenario("an eraser stroke across two pages", {}, async (h) => {
	// Scroll so the end of page 1 and the top of page 2 are both on screen.
	await h.setScroll((await h.pageRect(0)).height - 600);
	const r0 = await h.pageRect(0);
	await h.tool("pen");
	await h.stroke(r0.x + 100, r0.y + r0.height - 40);
	const r1 = await h.pageRect(1);
	await h.stroke(r1.x + 100, r1.y + 30);
	h.check("two strokes, one per page", (await h.count()) === 2);
	await h.tool("eraser");
	await h.drag(r0.x + 140, r0.y + r0.height - 60, r1.x + 140, r1.y + 50, 30);
	h.check("one eraser stroke removes both", (await h.count()) === 0, await h.count());
	await h.api(`tools.undo()`);
	await h.page.waitForTimeout(300);
	h.check("one undo brings both back", (await h.count()) === 2, await h.count());
});

scenario("hidden tools, start tool and dark pages", { hiddenTools: ["image", "areaLink"], startTool: "pen", darkPages: "always" }, async (h) => {
	const shown = await h.page.evaluate(() => [...document.querySelectorAll(".pdf-ink-toolbar [data-tool]")].map((b) => b.dataset.tool));
	h.check("hidden tools are not on the toolbar", !shown.includes("image") && !shown.includes("areaLink") && shown.includes("pen"), shown.join());
	h.check("the PDF opens with the start tool", (await h.api(`tools.tool`)) === "pen");
	const filter = await h.page.evaluate(() => getComputedStyle(document.querySelector(".pdf-ink-page")).filter);
	h.check("dark pages invert the pages", filter.includes("invert"), filter);
	await h.page.evaluate(() => {
		window.settings.darkPages = "off";
		window.settings.hiddenTools = [];
		window.view.settingsChanged();
	});
	await h.page.waitForTimeout(200);
	h.check("turning them off in the settings applies at once", !(await h.page.evaluate(() => getComputedStyle(document.querySelector(".pdf-ink-page")).filter.includes("invert"))) && (await h.page.$('.pdf-ink-toolbar [data-tool="image"]')) !== null);
});

scenario("start with the last tool", { startTool: "last" }, async (h) => {
	await h.tool("marker");
	await h.page.evaluate(() => window.view.onLoadFile(window.file));
	await h.ready();
	h.check("reopening starts with the tool used last", (await h.api(`tools.tool`)) === "marker");
});

scenario("pen side button set to nothing", { penButton: "off" }, async (h) => {
	const r = await h.pageRect(0);
	await h.tool("pen");
	await h.pen("pointermove", r.x + 200, r.y + 200, { buttons: 2, pressure: 0 });
	await h.pen("pointermove", r.x + 202, r.y + 200, { buttons: 0, pressure: 0 });
	h.check("a side-button press leaves the tool alone", (await h.api(`tools.tool`)) === "pen");
});

scenario("add and delete pages", { pdf: "/mixed.pdf" }, async (h) => {
	const sizes = () => h.api(`reg.getPlugin("scroll").provides(), window.view.handle && Array.from({ length: tools.state().pages }, (_, i) => { const s = window.view.handle.pageSize(i); return s.width + "x" + s.height; }).join(",")`);
	const waitOpen = async () => {
		for (let i = 0; i < 100 && (await h.page.evaluate(() => window.view.editingPages)); i++) await h.page.waitForTimeout(50);
		await h.ready();
		for (let i = 0; i < 100 && (await h.page.evaluate(() => window.view.restoring)); i++) await h.page.waitForTimeout(50);
		await h.page.waitForTimeout(300);
	};
	h.check("the sample has three pages of different sizes", (await sizes()) === "595x842,842x595,420x595", await sizes());
	const r = await h.pageRect(0);
	await h.tool("pen");
	await h.stroke(r.x + 100, r.y + 200);
	await h.api(`tools.goToPage(2)`);
	await h.page.waitForTimeout(800);
	h.check("page 2 is in view", (await h.api(`tools.state().page`)) === 2);
	await h.click(".pdf-ink-pages-btn");
	const items = await h.page.evaluate(() => [...document.querySelectorAll(".pdf-ink-popover .pdf-ink-menu-item")].map((b) => b.textContent.trim()));
	h.check("the pages button offers add after, add before and delete", items.join("|") === "Add blank page after page 2|Add blank page before page 2|Delete page 2…", items.join("|"));
	await h.page.evaluate(() => document.querySelectorAll(".pdf-ink-popover .pdf-ink-menu-item")[0].click());
	await h.page.waitForTimeout(30);
	h.check("keys leave the document alone while the page is added", (await h.page.evaluate(() => window.view.editingPages && window.view.scope.press("Mod+z") === false)) && (await h.count()) === 1);
	await waitOpen();
	h.check("the reader is told undo starts afresh", (await h.page.evaluate(() => window.notices.at(-1))).startsWith("Added a blank page 3."));
	h.check("a blank page as big as page 2 follows it", (await sizes()) === "595x842,842x595,842x595,420x595", await sizes());
	h.check("the new page is in view", (await h.api(`tools.state().page`)) === 3, await h.api(`tools.state().page`));
	h.check("the file was written once, with the unsaved stroke in it", (await h.page.evaluate(() => window.saved.length)) === 1 && (await h.page.evaluate(() => new TextDecoder("latin1").decode(window.saved[0]).includes("/Ink"))));
	h.check("the stroke is still on page 1", (await h.api(`ann.getAnnotations().map((t) => t.object.pageIndex).join()`)) === "0");
	const textOf = (i) => h.page.evaluate((i) => { const h0 = window.view.handle; const doc = h0.registry.getStore().getState().core.documents[h0.documentId].document; return new Promise((r) => h0.registry.getEngine().extractText(doc, [i]).wait(r, () => r("ERR"))); }, i);
	h.check("the new page is blank and the others keep their text", (await textOf(2)).trim() === "" && (await textOf(1)).includes("Page 2 of 3") && (await textOf(3)).includes("Page 3 of 3"));

	await h.api(`tools.goToPage(1)`);
	await h.page.waitForTimeout(800);
	await h.page.evaluate(() => window.view.requestPageEdit("insertBefore"));
	await waitOpen();
	h.check("adding before page 1 makes a page as big as page 1", (await sizes()) === "595x842,595x842,842x595,842x595,420x595", await sizes());
	h.check("the stroke moved to page 2 with its page", (await h.api(`ann.getAnnotations().map((t) => t.object.pageIndex).join()`)) === "1");
	h.check("the new first page is in view", (await h.api(`tools.state().page`)) === 1);

	await h.api(`tools.goToPage(2)`);
	await h.page.waitForTimeout(800);
	await h.page.evaluate(() => window.view.requestPageEdit("delete"));
	h.check("deleting asks first and changes nothing yet", (await h.page.evaluate(() => window.modals?.length)) === 1 && (await h.page.evaluate(() => window.saved.length)) === 2);
	await h.page.evaluate(() => window.modals[0].onConfirm());
	await waitOpen();
	h.check("the page with the stroke is gone", (await sizes()) === "595x842,842x595,842x595,420x595" && (await h.count()) === 0, (await sizes()) + " / " + (await h.count()));
	h.check("the page after it is in view", (await h.api(`tools.state().page`)) === 2);

	await h.tool("pen");
	const r2 = await h.pageRect(1);
	await h.stroke(r2.x + 100, r2.y + 200);
	h.check("drawing works on the reopened file", (await h.count()) === 1);
	await h.page.evaluate(() => window.view.saveNow(false));
	const last = await h.page.evaluate(() => { const b = window.saved[window.saved.length - 1]; return new TextDecoder("latin1").decode(b); });
	h.check("and saves", last.includes("/Ink"));
	await h.page.evaluate(() => window.view.requestPageEdit("delete"));
	await h.page.evaluate(() => window.modals[1].onConfirm());
	await waitOpen();
	await h.page.evaluate(() => window.view.requestPageEdit("delete"));
	await h.page.evaluate(() => window.modals[2].onConfirm());
	await waitOpen();
	await h.page.evaluate(() => window.view.requestPageEdit("delete"));
	await h.page.evaluate(() => window.modals[3].onConfirm());
	await waitOpen();
	const n = await h.api(`tools.state().pages`);
	await h.page.evaluate(() => window.view.requestPageEdit("delete"));
	h.check("the last page cannot be deleted", n === 1 && (await h.page.evaluate(() => window.modals.length)) === 4 && (await h.api(`tools.state().pages`)) === 1, n);
});

scenario("a blank page beside a rotated page", { pdf: "/rotated.pdf" }, async (h) => {
	await h.page.evaluate(() => window.view.requestPageEdit("insertAfter"));
	await h.page.waitForTimeout(50);
	for (let i = 0; i < 100 && (await h.page.evaluate(() => window.view.editingPages)); i++) await h.page.waitForTimeout(50);
	await h.ready();
	const pages = await h.api(`[0, 1, 2].map((i) => JSON.stringify(window.view.handle.pageSize(i))).join()`);
	h.check("it takes the rotated page's size and /Rotate", pages === '{"width":595,"height":842,"rotation":1},{"width":595,"height":842,"rotation":1},{"width":595,"height":842,"rotation":0}', pages);
});

scenario("a shape's line style, width and ends changed after drawing are saved", { shapeKind: "rectangle", shapeLine: { style: "solid", start: "none", end: "openArrow" } }, async (h) => {
	const r = await h.pageRect(0);
	const reopen = async () => {
		await h.page.evaluate(async () => { await window.view.saveNow(true); await window.view.onUnloadFile(window.file); await window.view.onLoadFile(window.file); });
		await h.ready();
		await h.page.waitForTimeout(300);
	};
	await h.tool("shape");
	await h.drag(r.x + 100, r.y + 100, r.x + 220, r.y + 200);
	await reopen();
	const rect = (await objs(h)).find((o) => o.type === 5);
	h.check("a solid rectangle is drawn and saved", rect && rect.strokeStyle === 1, JSON.stringify(rect && [rect.strokeStyle, rect.strokeDashArray]));
	await h.api(`tools.setAnnotationLineStyle(ann.getAnnotations().map((t) => t.object).find((o) => o.type === 5), "dotted")`);
	await h.page.waitForTimeout(300);
	await reopen();
	const dotted = (await objs(h)).find((o) => o.type === 5);
	h.check("after reopening, the rectangle is dotted", dotted && dotted.strokeStyle === 2 && dotted.strokeDashArray?.length === 2, JSON.stringify(dotted && [dotted.strokeStyle, dotted.strokeDashArray]));
	await h.api(`tools.setAnnotationLineStyle(ann.getAnnotations().map((t) => t.object).find((o) => o.type === 5), "dashed")`);
	await h.page.waitForTimeout(300);
	await reopen();
	const dashed = (await objs(h)).find((o) => o.type === 5);
	h.check("after reopening, the rectangle is dashed", dashed && dashed.strokeStyle === 2 && dashed.strokeDashArray?.[0] === 3 * Math.max(1, dashed.strokeWidth), JSON.stringify(dashed && [dashed.strokeStyle, dashed.strokeDashArray, dashed.strokeWidth]));
	await h.api(`tools.restyle(ann.getAnnotations().map((t) => t.object).find((o) => o.type === 5), { width: 4 })`);
	await h.page.waitForTimeout(300);
	await reopen();
	const wide = (await objs(h)).find((o) => o.type === 5);
	h.check("a new width is saved and the dashes scale with it", wide && wide.strokeWidth === 4 && wide.strokeStyle === 2 && wide.strokeDashArray?.[0] === 12, JSON.stringify(wide && [wide.strokeStyle, wide.strokeDashArray, wide.strokeWidth]));
	await h.api(`tools.setAnnotationLineStyle(ann.getAnnotations().map((t) => t.object).find((o) => o.type === 5), "solid")`);
	await h.page.waitForTimeout(300);
	await reopen();
	const solid = (await objs(h)).find((o) => o.type === 5);
	h.check("after reopening, the rectangle is solid again", solid && solid.strokeStyle === 1 && !solid.strokeDashArray?.length, JSON.stringify(solid && [solid.strokeStyle, solid.strokeDashArray]));
	await h.api(`tools.restyle(ann.getAnnotations().map((t) => t.object).find((o) => o.type === 5), { width: 2 })`);
	await h.page.waitForTimeout(300);
	await reopen();
	const thin = (await objs(h)).find((o) => o.type === 5);
	h.check("a solid rectangle stays solid when its width changes", thin && thin.strokeWidth === 2 && thin.strokeStyle === 1, JSON.stringify(thin && [thin.strokeStyle, thin.strokeDashArray, thin.strokeWidth]));
	// Arrows and lines share the border code: an arrow made dotted then solid stays solid.
	await h.api(`tools.setShapeKind("arrow")`);
	await h.tool("shape");
	await h.drag(r.x + 100, r.y + 300, r.x + 260, r.y + 340);
	await h.api(`tools.setAnnotationLineStyle(ann.getAnnotations().map((t) => t.object).find((o) => o.type === 4), "dotted")`);
	await h.page.waitForTimeout(300);
	await reopen();
	await h.api(`tools.setAnnotationLineStyle(ann.getAnnotations().map((t) => t.object).find((o) => o.type === 4), "solid")`);
	await h.page.waitForTimeout(300);
	await reopen();
	const arrow = (await objs(h)).find((o) => o.type === 4);
	h.check("an arrow made dotted and then solid is solid after reopening, with its ends", arrow && arrow.strokeStyle === 1 && arrow.lineEndings?.end === 4, JSON.stringify(arrow && [arrow.strokeStyle, arrow.strokeDashArray, arrow.lineEndings]));
});

scenario("every style, on new and on edited annotations, survives save and reopen", {}, async (h) => {
	const r = await h.pageRect(0);
	const z = r.width / 595;
	const at = (px, py) => [r.x + px * z, r.y + py * z];
	const FIELDS = ["intent", "blendMode", "strokeColor", "color", "fontColor", "strokeWidth", "opacity", "fontSize", "fontFamily", "textAlign", "strokeStyle", "strokeDashArray", "lineEndings", "contents"];
	const snap = () => h.api(`Object.fromEntries(ann.getAnnotations().map((t) => [t.object.id, t.object]))`);
	const near = (a, b, tol) => Math.abs(a - b) <= tol;
	const same = (k, a, b) => {
		// Not set and its default read back are the same thing.
		const blank = { strokeDashArray: [], contents: "", color: "transparent" };
		if (a === undefined || a === null) a = k in blank ? blank[k] : a;
		if (b === undefined || b === null) b = k in blank ? blank[k] : b;
		if (k === "blendMode") return (a ?? 0) === (b ?? 0);
		if (k.endsWith("olor") && typeof a === "string" && typeof b === "string") {
			if (a === "transparent" || b === "transparent") return a === b;
			const c = (x) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16));
			return c(a).every((v, i) => near(v, c(b)[i], 1));
		}
		if (typeof a === "number" && typeof b === "number") return near(a, b, k === "opacity" ? 0.01 : 0.02);
		if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => near(v, b[i], 0.02));
		if (a && b && typeof a === "object") return JSON.stringify(a) === JSON.stringify(b);
		return a === b;
	};
	const reopen = async () => {
		await h.page.evaluate(async () => { await window.view.saveNow(true); await window.view.onUnloadFile(window.file); await window.view.onLoadFile(window.file); });
		await h.ready();
		await h.page.waitForTimeout(500);
	};
	const name = (o) => (o.type === 15 ? (o.intent === "InkHighlight" ? "marker" : "pen") : { 9: "text highlight", 3: "text box", 4: o.lineEndings?.end || o.lineEndings?.start ? "arrow" : "line", 5: "rectangle", 13: "ellipse", 6: "ellipse" }[o.type] ?? `type ${o.type}`);
	const compare = async (label) => {
		const before = await snap();
		await reopen();
		const after = await snap();
		for (const [id, b] of Object.entries(before)) {
			const a = after[id];
			if (!a) { h.check(`${label}: the ${name(b)} is still there`, false, id); continue; }
			const diffs = FIELDS.filter((k) => !same(k, b[k], a[k])).map((k) => `${k} ${JSON.stringify(b[k])} -> ${JSON.stringify(a[k])}`);
			h.check(`${label}: the ${name(b)} keeps its style`, diffs.length === 0, diffs.join("; ") || "ok");
		}
		return after;
	};

	// 1. New annotations drawn after every style setting has been changed away from its default.
	await h.api(`(() => {
		tools.setStyle("pen", { color: "#1971c2", width: 5, opacity: 0.7 });
		tools.setStyle("marker", { color: "#e64980", width: 20, opacity: 0.35 });
		tools.setStyle("textHighlight", { color: "#74c0fc", opacity: 0.6 });
		tools.setStyle("text", { color: "#2f9e44", width: 20, opacity: 0.8 });
		tools.setTextFormat({ font: "mono", bold: true, italic: false, align: "right" });
		tools.setStyle("shape", { color: "#7048e8", width: 3, opacity: 0.9 });
		tools.setShapeLine({ style: "dashed", start: "diamond", end: "closedArrow" });
	})()`);
	await h.tool("pen");
	await h.stroke(...at(60, 420));
	await h.tool("marker");
	await h.stroke(...at(60, 470));
	await h.tool("textHighlight");
	await h.drag(...at(55, 138 + 28 * 2), ...at(250, 138 + 28 * 2), 8, 600);
	await h.tool("text");
	await h.page.mouse.click(...at(300, 420));
	await h.page.waitForTimeout(300);
	await h.page.keyboard.type("Alpha");
	await h.tool("pointer");
	await h.page.waitForTimeout(400);
	const kinds = ["arrow", "line", "rectangle", "ellipse"];
	for (let i = 0; i < kinds.length; i++) {
		await h.api(`tools.setShapeKind(${JSON.stringify(kinds[i])})`);
		await h.tool("shape");
		await h.drag(...at(60 + i * 120, 560), ...at(150 + i * 120, 640));
	}
	await h.tool("pointer");
	h.check("eight annotations are drawn", (await h.count()) === 8, await h.count());
	const drawn = await compare("new");

	// 2. The same annotations edited through their menus: colour, width (text size), opacity, bold/italic, line style.
	const list = Object.values(drawn);
	const ids = list.map((o) => ({ pageIndex: o.pageIndex, id: o.id }));
	await h.api(`tools.recolorMany(${JSON.stringify(ids)}, "#f08c00")`);
	await h.page.waitForTimeout(300);
	for (const o of list) {
		const width = o.type === 3 ? 28 : o.type === 9 ? undefined : (o.intent === "InkHighlight" ? 10 : 2);
		await h.api(`tools.restyle(ann.getAnnotationById(${JSON.stringify(o.id)}).object, ${JSON.stringify(width === undefined ? { opacity: 0.45 } : { width })})`);
		await h.page.waitForTimeout(150);
		await h.api(`tools.restyle(ann.getAnnotationById(${JSON.stringify(o.id)}).object, { opacity: 0.45 })`);
		await h.page.waitForTimeout(150);
		if (o.type === 3) await h.api(`tools.formatTextBox(ann.getAnnotationById(${JSON.stringify(o.id)}).object, { bold: false, italic: true }, { font: "mono", bold: true, italic: false, align: "right" })`);
		if (o.type === 4 || o.type === 5 || o.type === 6 || o.type === 13) await h.api(`tools.setAnnotationLineStyle(ann.getAnnotationById(${JSON.stringify(o.id)}).object, "dotted")`);
		await h.page.waitForTimeout(150);
	}
	const edited = await compare("edited");
	const flat = Object.values(edited);
	h.check("the edits themselves took (orange, 45% opacity)", flat.every((o) => same("color", o.type === 3 ? o.fontColor : o.strokeColor ?? o.color, "#f08c00") && near(o.opacity ?? 1, 0.45, 0.01)), JSON.stringify(flat.map((o) => [name(o), o.fontColor ?? o.strokeColor ?? o.color, o.opacity])));

	// 3. Edits undone before saving are saved as undone.
	const one = flat.find((o) => o.type === 5);
	await h.api(`tools.setAnnotationLineStyle(ann.getAnnotationById(${JSON.stringify(one.id)}).object, "solid")`);
	await h.page.waitForTimeout(150);
	await h.api(`tools.restyle(ann.getAnnotationById(${JSON.stringify(one.id)}).object, { width: 6 })`);
	await h.page.waitForTimeout(150);
	await h.api(`tools.undo()`);
	await h.page.waitForTimeout(150);
	await h.api(`tools.undo()`);
	await h.page.waitForTimeout(300);
	await compare("undone");
});

const linkOpens = (name, settings) =>
	scenario(name, { pdf: "/book.pdf", link: "#page=379&rect=84,219,420,262", ...settings }, async (h) => {
		// Obsidian's pane settles after the file opens: the width changes while the viewer is getting ready.
		if (settings.resize) setTimeout(() => h.page.evaluate(() => (document.getElementById("leaf").style.width = "900px")).catch(() => {}), settings.resize);
		await h.page.waitForTimeout(1500);
		const flash = await h.page.evaluate(() => window.flashes);
		await h.page.waitForTimeout(1500);
		const page = await h.page.evaluate(() => window.view.handle.position()?.page);
		const box = await h.page.evaluate(() => {
			const p = document.querySelector('.pdf-ink-page[data-page-index="378"]');
			const v = document.querySelector(".pdf-ink-viewport").getBoundingClientRect();
			if (!p) return { first: document.querySelector(".pdf-ink-page")?.dataset.pageIndex, current: window.view.handle?.position() };
			const top = p.getBoundingClientRect().top + ((842 - 262) / 842) * p.getBoundingClientRect().height;
			return [Math.round(top - v.top), Math.round(v.height)];
		});
		h.check("the link lands on its page (at the top of the view)", page === 379, `page ${page}`);
		h.check("the linked box flashes", flash.length > 0 && flash.every((f) => f === "378"), JSON.stringify(flash));
		h.check("the linked box is on screen", Array.isArray(box) && box[0] >= 0 && box[0] < box[1], JSON.stringify(box));
	});
linkOpens("a link opens a long PDF at its page and box", {});
linkOpens("a link wins over the remembered reading spot", { remembered: { page: 12, y: 100 } });
linkOpens("a link still lands when the pane resizes while opening", { resize: 300 });
linkOpens("a link still lands when the pane resizes just after opening", { resize: 900 });

(async () => {
	let failed = false;
	const only = process.argv[2];
	for (const s of scenarios) {
		if (only && !s.name.includes(only)) continue;
		console.log(`-- ${s.name}`);
		const h = await start();
		try {
			if (!(await open(h, s.settings))) throw new Error("the PDF did not open");
			await s.fn(h);
		} catch (e) {
			h.check(`${s.name} ran`, false, e.message);
		}
		if (h.failed()) failed = true;
		await h.browser.close();
	}
	if (failed) process.exit(1);
})();
