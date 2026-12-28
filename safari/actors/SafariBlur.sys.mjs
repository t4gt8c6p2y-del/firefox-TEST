/* Flou de KDE derrière la fenêtre.
 *
 * Le flou est calculé par KWin, sur la carte graphique : Firefox ne copie et ne
 * traite aucune image. On indique seulement à KWin les rectangles à flouter,
 * quand la taille de la fenêtre ou l'onglet change.
 *
 * Trois façons de le demander, selon la session :
 *   - Wayland, Plasma 6.7 et plus : ext-background-effect-v1 ;
 *   - Wayland, Plasma plus ancien : org_kde_kwin_blur ;
 *   - X11 : la propriété _KDE_NET_WM_BLUR_BEHIND_REGION.
 */

const { ctypes } = ChromeUtils.importESModule(
  "moz-src:///toolkit/components/ctypes/ctypes.sys.mjs"
);

const ABI = ctypes.default_abi;
const ptr = ctypes.voidptr_t;
const u32 = ctypes.uint32_t;
const int = ctypes.int;
const str = ctypes.char.ptr;
const nothing = ctypes.void_t;

// Tout ce que la bibliothèque Wayland garde en mémoire doit rester vivant ici.
const keep = [];
const hold = value => {
  keep.push(value);
  return value;
};
const cstring = text => hold(ctypes.char.array()(text)).addressOfElement(0);
const number = value => ctypes.cast(ctypes.uintptr_t(value), ptr);
const isNull = value => !value || value.isNull();

/** Les arguments d'une requête Wayland (une case par argument). */
function args(...values) {
  const array = ptr.array(Math.max(values.length, 1))();
  values.forEach((value, i) => (array[i] = value));
  return array;
}

/* ---- Description des protocoles Wayland ---- */

const Interface = new ctypes.StructType("wl_interface");
const Message = new ctypes.StructType("wl_message", [
  { name: str },
  { signature: str },
  { types: Interface.ptr.ptr },
]);
Interface.define([
  { name: str },
  { version: int },
  { method_count: int },
  { methods: Message.ptr },
  { event_count: int },
  { events: Message.ptr },
]);

function messages(list) {
  const array = hold(Message.array(Math.max(list.length, 1))());
  list.forEach(([name, signature], i) => {
    const types = hold(Interface.ptr.array(4)());
    array[i].name = cstring(name);
    array[i].signature = cstring(signature);
    array[i].types = types.addressOfElement(0);
  });
  return array.addressOfElement(0);
}

function protocol(name, requests, events = []) {
  const object = hold(new Interface());
  object.name = cstring(name);
  object.version = 1;
  object.method_count = requests.length;
  object.methods = messages(requests);
  object.event_count = events.length;
  object.events = messages(events);
  return object;
}

/* ---- Bibliothèques du système ---- */

function openSystem() {
  const gdk = ctypes.open("libgdk-3.so.0");
  const gobject = ctypes.open("libgobject-2.0.so.0");
  const fn = (library, name, result, ...parameters) =>
    library.declare(name, ABI, result, ...parameters);
  return {
    gdk,
    windowDisplay: fn(gdk, "gdk_window_get_display", ptr, ptr),
    toplevel: fn(gdk, "gdk_window_get_toplevel", ptr, ptr),
    parent: fn(gdk, "gdk_window_get_parent", ptr, ptr),
    position: fn(
      gdk,
      "gdk_window_get_position",
      nothing,
      ptr,
      int.ptr,
      int.ptr
    ),
    typeName: fn(gobject, "g_type_name_from_instance", str, ptr),
    width: fn(gdk, "gdk_window_get_width", int, ptr),
    redraw: fn(gdk, "gdk_window_invalidate_rect", nothing, ptr, ptr, int),
    scaleFactor: fn(gdk, "gdk_window_get_scale_factor", int, ptr),
  };
}

/* ---- Wayland ---- */

function openWayland(system, display) {
  const wl = ctypes.open("libwayland-client.so.0");
  const fn = (library, name, result, ...parameters) =>
    library.declare(name, ABI, result, ...parameters);

  const wlDisplay = fn(
    system.gdk,
    "gdk_wayland_display_get_wl_display",
    ptr,
    ptr
  )(display);
  const compositor = fn(
    system.gdk,
    "gdk_wayland_display_get_wl_compositor",
    ptr,
    ptr
  )(display);
  const getSurface = fn(
    system.gdk,
    "gdk_wayland_window_get_wl_surface",
    ptr,
    ptr
  );

  const createQueue = fn(wl, "wl_display_create_queue", ptr, ptr);
  const createWrapper = fn(wl, "wl_proxy_create_wrapper", ptr, ptr);
  const destroyWrapper = fn(wl, "wl_proxy_wrapper_destroy", nothing, ptr);
  const setQueue = fn(wl, "wl_proxy_set_queue", nothing, ptr, ptr);
  const roundtrip = fn(wl, "wl_display_roundtrip_queue", int, ptr, ptr);
  const dispatch = fn(
    wl,
    "wl_display_dispatch_queue_pending",
    int,
    ptr,
    ptr
  );
  const flush = fn(wl, "wl_display_flush", int, ptr);
  const addListener = fn(wl, "wl_proxy_add_listener", int, ptr, ptr.ptr, ptr);
  const marshal = fn(wl, "wl_proxy_marshal_array", nothing, ptr, u32, ptr.ptr);
  const construct = fn(
    wl,
    "wl_proxy_marshal_array_constructor",
    ptr,
    ptr,
    u32,
    ptr.ptr,
    ptr
  );
  const constructVersioned = fn(
    wl,
    "wl_proxy_marshal_array_constructor_versioned",
    ptr,
    ptr,
    u32,
    ptr.ptr,
    ptr,
    u32
  );
  const destroyProxy = fn(wl, "wl_proxy_destroy", nothing, ptr);

  const registryInterface = wl.declare("wl_registry_interface", Interface);
  const regionInterface = wl.declare("wl_region_interface", Interface);

  const request = (proxy, opcode, ...values) =>
    marshal(proxy, opcode, args(...values).addressOfElement(0));
  const create = (proxy, opcode, iface, ...values) =>
    construct(
      proxy,
      opcode,
      args(...values).addressOfElement(0),
      iface.address()
    );
  const destroy = (proxy, opcode) => {
    request(proxy, opcode);
    destroyProxy(proxy);
  };

  /* Liste des services proposés par KWin, lue une seule fois. */
  const queue = createQueue(wlDisplay);
  const wrapper = createWrapper(wlDisplay);
  setQueue(wrapper, queue);
  const registry = create(wrapper, 1, registryInterface, ptr(null));
  destroyWrapper(wrapper);
  if (isNull(registry)) {
    return null;
  }

  const globals = new Map();
  const Global = ctypes.FunctionType(ABI, nothing, [ptr, ptr, u32, str, u32])
    .ptr;
  const Removed = ctypes.FunctionType(ABI, nothing, [ptr, ptr, u32]).ptr;
  const listener = hold(args(ptr(null), ptr(null)));
  listener[0] = ctypes.cast(
    hold(
      Global((data, proxy, name, iface) => {
        globals.set(iface.readString(), name);
      })
    ),
    ptr
  );
  listener[1] = ctypes.cast(hold(Removed(() => {})), ptr);
  addListener(registry, listener.addressOfElement(0), null);
  roundtrip(wlDisplay, queue);

  const bind = (name, iface) =>
    constructVersioned(
      registry,
      0,
      args(
        number(globals.get(name)),
        ctypes.cast(cstring(name), ptr),
        number(1),
        ptr(null)
      ).addressOfElement(0),
      iface.address(),
      1
    );

  /** Effectue `callback` avec une région Wayland faite des rectangles donnés. */
  function withRegion(rects, callback) {
    const region = create(compositor, 1, regionInterface, ptr(null));
    for (const rect of rects) {
      request(region, 1, ...rect.map(number));
    }
    callback(region);
    destroy(region, 0);
  }

  let manager = null;
  let effect = null;
  let supported = () => true;

  if (globals.has("ext_background_effect_manager_v1")) {
    const Manager = protocol(
      "ext_background_effect_manager_v1",
      [
        ["destroy", ""],
        ["get_background_effect", "no"],
      ],
      [["capabilities", "u"]]
    );
    const Effect = protocol("ext_background_effect_surface_v1", [
      ["destroy", ""],
      ["set_blur_region", "?o"],
    ]);
    manager = bind("ext_background_effect_manager_v1", Manager);
    let capabilities = 0;
    const Capabilities = ctypes.FunctionType(ABI, nothing, [ptr, ptr, u32]).ptr;
    const events = hold(args(ptr(null)));
    events[0] = ctypes.cast(
      hold(
        Capabilities((data, proxy, flags) => {
          capabilities = flags;
        })
      ),
      ptr
    );
    addListener(manager, events.addressOfElement(0), null);
    roundtrip(wlDisplay, queue);
    supported = () => {
      // L'utilisateur peut couper l'effet « Flou » de KDE à tout moment.
      dispatch(wlDisplay, queue);
      return !!(capabilities & 1);
    };
    effect = {
      create: surface => create(manager, 1, Effect, ptr(null), surface),
      set(object, surface, rects) {
        withRegion(rects, region => request(object, 1, region));
        return object;
      },
      remove: object => destroy(object, 0),
    };
  } else if (globals.has("org_kde_kwin_blur_manager")) {
    const Manager = protocol("org_kde_kwin_blur_manager", [
      ["create", "no"],
      ["unset", "o"],
    ]);
    const Blur = protocol("org_kde_kwin_blur", [
      ["commit", ""],
      ["set_region", "?o"],
      ["release", ""],
    ]);
    manager = bind("org_kde_kwin_blur_manager", Manager);
    effect = {
      // Jusqu'à Plasma 6.6, KWin ne relit la zone que si la surface reçoit un
      // nouvel objet de flou : on en crée un à chaque changement, et l'ancien
      // n'est libéré qu'une fois le nouveau appliqué.
      create: () => null,
      set(previous, surface, rects) {
        const next = create(manager, 0, Blur, ptr(null), surface);
        withRegion(rects, region => request(next, 1, region));
        request(next, 0);
        return next;
      },
      retire: previous => previous && destroy(previous, 2),
      remove(object, surface) {
        if (surface) {
          request(manager, 1, surface);
        }
        if (object) {
          destroy(object, 2);
        }
      },
    };
  } else {
    return null;
  }

  return {
    pixels: false,
    supported,
    surface(window) {
      const surface = getSurface(window);
      return isNull(surface) ? null : surface;
    },
    create: effect.create,
    set(object, surface, rects, window) {
      const next = effect.set(object, surface, rects);
      // Comme les applications KDE, on demande à la bibliothèque graphique de
      // redessiner la fenêtre : c'est elle qui valide la demande, au bon
      // moment. La valider nous-mêmes pouvait tomber au milieu d'un
      // redimensionnement.
      system.redraw(window, null, 0);
      flush(wlDisplay);
      return next;
    },
    retire(previous) {
      effect.retire?.(previous);
      flush(wlDisplay);
    },
    remove(object, surface, window) {
      effect.remove(object, surface);
      if (surface) {
        system.redraw(window, null, 0);
      }
      flush(wlDisplay);
    },
  };
}

/* ---- X11 ---- */

function openX11(system, display) {
  const fn = (name, result, ...parameters) =>
    system.gdk.declare(name, ABI, result, ...parameters);
  const intern = fn("gdk_atom_intern", ptr, str, int);
  const change = fn(
    "gdk_property_change",
    nothing,
    ptr,
    ptr,
    ptr,
    int,
    int,
    ptr,
    int
  );
  const remove = fn("gdk_property_delete", nothing, ptr, ptr);
  const get = fn(
    "gdk_property_get",
    int,
    ptr,
    ptr,
    ptr,
    ctypes.unsigned_long,
    ctypes.unsigned_long,
    int,
    ptr.ptr,
    int.ptr,
    int.ptr,
    ptr.ptr
  );
  const free = ctypes
    .open("libglib-2.0.so.0")
    .declare("g_free", ABI, nothing, ptr);
  const root = fn("gdk_screen_get_root_window", ptr, ptr)(
    fn("gdk_display_get_default_screen", ptr, ptr)(display)
  );
  const property = intern("_KDE_NET_WM_BLUR_BEHIND_REGION", 0);
  const cardinal = intern("CARDINAL", 0);

  return {
    pixels: true, // X11 compte en pixels de l'écran
    supported() {
      // KWin signale sur la fenêtre racine que le flou est disponible.
      const type = ptr.array(1)();
      const format = int.array(1)();
      const length = int.array(1)();
      const data = ptr.array(1)();
      const found = get(
        root,
        property,
        null,
        0,
        4,
        0,
        type.addressOfElement(0),
        format.addressOfElement(0),
        length.addressOfElement(0),
        data.addressOfElement(0)
      );
      if (!isNull(data[0])) {
        free(data[0]);
      }
      return !!found;
    },
    surface: window => window,
    create: () => true,
    retire() {},
    set(object, window, rects) {
      const values = ctypes.unsigned_long.array(rects.length * 4)(rects.flat());
      change(
        window,
        property,
        cardinal,
        32,
        0,
        ctypes.cast(values.addressOfElement(0), ptr),
        values.length
      );
    },
    remove(object, window) {
      if (window) {
        remove(window, property);
      }
    },
  };
}

/* ---- Par fenêtre ---- */

let system = null;
let backend; // undefined : pas encore essayé ; null : pas de flou possible
const windows = new WeakMap();

/** La fenêtre système (GdkWindow) de premier niveau, et le décalage du contenu. */
function nativeWindow(win) {
  const handle = win.docShell.treeOwner
    .QueryInterface(Ci.nsIInterfaceRequestor)
    .getInterface(Ci.nsIBaseWindow).nativeHandle;
  const inner = number(ctypes.UInt64(handle));
  if (isNull(inner)) {
    return null;
  }
  system ??= openSystem();
  const top = system.toplevel(inner);
  const x = int.array(1)();
  const y = int.array(1)();
  let left = 0;
  let upper = 0;
  for (
    let current = inner;
    !isNull(current) && current.toString() != top.toString();
    current = system.parent(current)
  ) {
    system.position(
      current,
      x.addressOfElement(0),
      y.addressOfElement(0)
    );
    left += x[0];
    upper += y[0];
  }
  return { inner, top, left, upper };
}

function getBackend(window) {
  if (backend === undefined) {
    backend = null;
    try {
      const display = system.windowDisplay(window);
      const type = system.typeName(display).readString();
      if (type == "GdkWaylandDisplay") {
        backend = openWayland(system, display);
      } else if (type == "GdkX11Display") {
        backend = openX11(system, display);
      }
    } catch (e) {
      console.error("Thème Safari, flou de KDE indisponible :", e);
    }
  }
  return backend;
}

export const SafariBlur = {
  /** KWin sait-il flouter derrière cette fenêtre ? */
  available(win) {
    try {
      const native = nativeWindow(win);
      return !!native && !!getBackend(native.top)?.supported();
    } catch (e) {
      console.error("Thème Safari, flou de KDE :", e);
      return false;
    }
  },

  /**
   * Floute les rectangles [x, y, largeur, hauteur], en pixels CSS comptés depuis
   * le coin de la fenêtre.
   */
  apply(win, rects) {
    try {
      const native = nativeWindow(win);
      const driver = native && getBackend(native.top);
      if (!driver) {
        return false;
      }
      const surface = driver.surface(native.top);
      if (!surface) {
        return false;
      }
      let state = windows.get(win);
      // La surface change si la fenêtre a été masquée puis réaffichée.
      if (state && state.surface.toString() != surface.toString()) {
        driver.remove(state.object, null);
        driver.retire(state.stale);
        state = null;
      }
      if (!state) {
        state = { surface, object: driver.create(surface) };
        windows.set(win, state);
      }
      // Des pixels CSS aux unités de la fenêtre système : tient compte de
      // l'échelle d'affichage de KDE, même fractionnaire.
      const unit = system.width(native.inner) / win.innerWidth;
      const device = driver.pixels ? system.scaleFactor(native.top) : 1;
      // Sous Wayland, KWin compte la zone à partir du bord visible de la
      // fenêtre, pas du bord de sa surface (qui déborde de la largeur de
      // l'ombre). Ajouter cette marge laissait une bande nette à gauche et en
      // haut dès que la fenêtre n'était pas agrandie. Sous X11, il faut
      // l'ajouter.
      const fromVisibleEdge =
        !driver.pixels &&
        win.document.documentElement.hasAttribute("customtitlebar");
      const offsetX = fromVisibleEdge ? 0 : native.left;
      const offsetY = fromVisibleEdge ? 0 : native.upper;
      const object = driver.set(
        state.object,
        surface,
        rects.map(([x, y, width, height]) => {
          // On arrondit les bords, pour que les bandes restent jointives.
          const at = (value, shift) =>
            Math.max(0, Math.round((value * unit + shift) * device));
          const left = at(x, offsetX);
          const top = at(y, offsetY);
          return [
            left,
            top,
            at(x + width, offsetX) - left,
            at(y + height, offsetY) - top,
          ];
        }),
        native.top
      );
      // Certaines versions de KWin demandent un nouvel objet à chaque fois.
      // L'ancien n'est libéré qu'au changement suivant, quand le nouveau est
      // sûrement en place : sans cela le flou clignote.
      if (object && object !== state.object) {
        driver.retire(state.stale);
        state.stale = state.object;
        state.object = object;
      }
      return true;
    } catch (e) {
      console.error("Thème Safari, flou de KDE :", e);
      return false;
    }
  },

  /** Retire le flou d'une fenêtre qui reste ouverte. */
  release(win) {
    const state = windows.get(win);
    if (!state || !backend) {
      return;
    }
    windows.delete(win);
    try {
      // La surface mémorisée a pu être détruite depuis : on ne lui parle que
      // si la fenêtre nous redonne la même.
      const native = nativeWindow(win);
      const surface = native && backend.surface(native.top);
      const alive = surface && surface.toString() == state.surface.toString();
      backend.remove(state.object, alive ? surface : null, native?.top);
      backend.retire(state.stale);
    } catch (e) {
      console.error("Thème Safari, flou de KDE :", e);
    }
  },

  /**
   * À la fermeture d'une fenêtre. Sa surface est déjà détruite (KWin retire le
   * flou avec elle) : on ne libère que nos propres objets, sans la toucher,
   * sinon Firefox plante.
   */
  forget(win) {
    const state = windows.get(win);
    if (!state || !backend) {
      return;
    }
    windows.delete(win);
    try {
      backend.remove(state.object, null);
      backend.retire(state.stale);
    } catch (e) {
      console.error("Thème Safari, flou de KDE :", e);
    }
  },
};
