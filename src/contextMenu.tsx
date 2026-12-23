// "Manage Launch Options..." in a game's context menu. Start on Home, Start in the library and the gear button on a game's
// page all open the same Steam menu, but it is drawn and redrawn differently, so it is patched at both of those moments.
// The patching follows the SteamGridDB plugin's "Change Artwork..." item. Everything here is undocumented Steam internals.
import * as DFL from "@decky/ui";

const D = DFL as any;
const ITEM_KEY = "launch-manager-options";

function findMenuClass(): any {
  try {
    const c = D.findVar?.((v: any) => v?.prototype?.AddToNewCollection && v?.prototype?.AddToFavorites && v?.prototype?.BuildManageSubmenu);
    if (c) return c;
  } catch {
    /* older Decky or Steam: try the older way */
  }
  try {
    const mod = D.findModuleByExport((e: any) => e?.toString && e.toString().includes("().LibraryContextMenu"));
    const fn: any = Object.values(mod).find((x: any) => x?.toString().includes("navigator:"));
    // never fake-render nothing: it would leave React's hooks stubbed
    return typeof fn === "function" ? D.fakeRenderComponent(fn).type : null;
  } catch {
    try {
      D.removeHookStubs?.();
    } catch {
      /* ignore */
    }
    return null;
  }
}

const ownerId = (x: any): number => x?._owner?.pendingProps?.overview?.appid || 0;
const propId = (tree: any): number =>
  D.findInTree(tree, (x: any) => x?.app?.appid, { walkable: ["props", "children"] })?.app?.appid || 0;
const hasCode = (tree: any, text: string): boolean =>
  !!D.findInReactTree(tree, (x: any) => x?.onSelected && x.onSelected.toString().includes(text));

/** Adds the menu item; returns the function that removes the patches again. */
export function patchGameMenu(onOpen: (appid: number) => void, enabled: () => boolean): () => void {
  const Menu = findMenuClass();
  if (!Menu?.prototype?.render) {
    console.warn("[Launch Manager] game context menu not found");
    return () => {};
  }

  let alive = true;
  let appid = 0; // the game of the menu drawn last
  let innerDone = false;
  const patches: any[] = [];
  const seen = new Set<any>();

  const strip = (items: any[]) => {
    for (let i = items.length - 1; i >= 0; i--) if (items[i]?.key === ITEM_KEY) items.splice(i, 1);
  };
  const add = (items: any) => {
    if (!Array.isArray(items)) return;
    strip(items);
    if (!alive || !enabled()) return; // asked each time, so the toggle works without a restart
    // just above "Properties..."; submenus have no such entry and are left alone
    const at = items.findIndex((item: any) => hasCode(item, "AppProperties"));
    if (at < 0) return;
    // the items can be newer than `appid` (a menu reused for another game), so they are asked first
    const newer = items.find((x: any) => ownerId(x) && ownerId(x) !== appid);
    const id = newer ? ownerId(newer) : propId(items) || appid;
    if (!id) return;
    items.splice(
      at,
      0,
      <D.MenuItem key={ITEM_KEY} onSelected={() => onOpen(id)}>
        Manage Launch Options...
      </D.MenuItem>,
    );
  };

  const hookInner = (proto: any) => {
    if (!alive || !proto?.render || seen.has(proto)) return;
    seen.add(proto);
    innerDone = true;
    patches.push(
      D.afterPatch(proto, "render", (_: any[], ret: any) => {
        try {
          const items = ret?.props?.children?.[0];
          if (items && hasCode(items, "launchSource")) add(items);
        } catch {
          /* leave the menu as it is */
        }
        return ret;
      }),
    );
    // Steam refreshing the game's data while the menu is open
    if (typeof proto.shouldComponentUpdate === "function") {
      patches.push(
        D.afterPatch(proto, "shouldComponentUpdate", ([next]: any[], should: any) => {
          try {
            strip(next.children);
            if (should === true) add(next.children);
          } catch {
            /* not this menu */
          }
          return should;
        }),
      );
    }
  };

  patches.push(
    D.afterPatch(Menu.prototype, "render", (_: any[], component: any) => {
      try {
        appid = ownerId(component) || propId(component?.props?.children);
        if (!innerDone && typeof component?.type === "function") {
          D.afterPatch(component, "type", (__: any[], ret: any) => {
            hookInner(ret?.type?.prototype);
            return ret;
          });
        } else {
          add(component?.props?.children);
        }
      } catch {
        /* leave the menu as it is */
      }
      return component;
    }),
  );

  return () => {
    alive = false;
    patches.reverse().forEach((p) => {
      try {
        p.unpatch();
      } catch {
        /* ignore */
      }
    });
  };
}
