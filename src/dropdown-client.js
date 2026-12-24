/* Ownerz shared dropdown enhancer.
   Progressive enhancement only: the native <select> stays in the DOM as
   the form/value/event source of truth and as the no-JS fallback. */
(function () {
  "use strict";
  if (window.__ownerzDropdowns) return;
  window.__ownerzDropdowns = true;

  var uid = 0;
  var records = new WeakMap();
  var all = [];
  var openRecord = null;

  function textOf(option) {
    return String((option && (option.label || option.textContent)) || "").trim();
  }
  function optionHidden(option) {
    return Boolean(option.hidden || option.style.display === "none" ||
      (option.parentElement && option.parentElement.tagName === "OPTGROUP" &&
        (option.parentElement.hidden || option.parentElement.disabled)));
  }
  function enabledOptions(select) {
    return Array.prototype.filter.call(select.options, function (option) {
      return !option.disabled && !optionHidden(option);
    });
  }
  function selectedOption(select) {
    return select.options[select.selectedIndex] || select.options[0] || null;
  }
  function labelFor(select) {
    if (select.getAttribute("aria-label")) return select.getAttribute("aria-label");
    if (select.id) {
      var explicit = document.querySelector('label[for="' + CSS.escape(select.id) + '"]');
      if (explicit) return explicit.textContent.replace(/\s+/g, " ").trim();
    }
    var wrap = select.closest("label");
    if (wrap) {
      var clone = wrap.cloneNode(true);
      Array.prototype.forEach.call(clone.querySelectorAll("select,button,input,textarea"), function (n) { n.remove(); });
      return clone.textContent.replace(/\s+/g, " ").trim();
    }
    return select.name || "Choose an option";
  }

  function sync(record) {
    var select = record.select;
    if (!select.isConnected) { close(record); return; }
    var option = selectedOption(select);
    record.value.textContent = option ? textOf(option) : "Choose an option";
    record.button.disabled = Boolean(select.disabled);
    record.button.setAttribute("aria-label", labelFor(select) + ": " + record.value.textContent);
    record.button.title = record.value.textContent;
    if (record.open) renderOptions(record);
  }

  function position(record) {
    var rect = record.button.getBoundingClientRect();
    var menu = record.menu;
    var viewportW = document.documentElement.clientWidth || window.innerWidth;
    var viewportH = window.innerHeight;
    var width = Math.min(Math.max(rect.width, 220), viewportW - 16);
    menu.style.width = width + "px";
    menu.style.left = Math.max(8, Math.min(rect.left, viewportW - width - 8)) + "px";
    var below = viewportH - rect.bottom - 12;
    var above = rect.top - 12;
    var flip = below < 220 && above > below;
    menu.style.maxHeight = Math.max(132, Math.min(360, flip ? above : below)) + "px";
    if (flip) {
      menu.style.top = "auto";
      menu.style.bottom = Math.max(8, viewportH - rect.top + 6) + "px";
    } else {
      menu.style.bottom = "auto";
      menu.style.top = Math.min(viewportH - 52, rect.bottom + 6) + "px";
    }
  }

  function setActive(record, option, scroll) {
    record.active = option || null;
    Array.prototype.forEach.call(record.menu.querySelectorAll(".oz-dd-option"), function (node) {
      var active = node._ozOption === record.active;
      node.classList.toggle("oz-dd-active", active);
      if (active) record.button.setAttribute("aria-activedescendant", node.id);
    });
    if (!record.active) record.button.removeAttribute("aria-activedescendant");
    if (scroll && record.active) {
      var node = record.menu.querySelector('[data-oz-index="' + record.active.index + '"]');
      if (node) node.scrollIntoView({ block: "nearest" });
    }
  }

  function renderOptions(record) {
    var select = record.select;
    record.menu.textContent = "";
    var lastGroup = null;
    var visible = 0;
    Array.prototype.forEach.call(select.children, function (child) {
      var options = child.tagName === "OPTGROUP" ? Array.prototype.slice.call(child.children) : [child];
      if (child.tagName === "OPTGROUP") {
        var groupVisible = options.some(function (o) { return !optionHidden(o); });
        if (groupVisible && child.label !== lastGroup) {
          var group = document.createElement("div");
          group.className = "oz-dd-group";
          group.textContent = child.label;
          group.setAttribute("aria-hidden", "true");
          record.menu.appendChild(group);
          lastGroup = child.label;
        }
      }
      options.forEach(function (option) {
        if (option.tagName !== "OPTION" || optionHidden(option)) return;
        visible += 1;
        var item = document.createElement("div");
        item.className = "oz-dd-option";
        item.id = record.menu.id + "-option-" + option.index;
        item.dataset.ozIndex = String(option.index);
        item._ozOption = option;
        item.setAttribute("role", "option");
        item.setAttribute("aria-selected", String(option.selected));
        if (option.disabled) item.setAttribute("aria-disabled", "true");
        var label = document.createElement("span");
        label.textContent = textOf(option);
        item.appendChild(label);
        item.addEventListener("pointerenter", function () {
          if (!option.disabled) setActive(record, option, false);
        });
        item.addEventListener("click", function (event) {
          event.preventDefault();
          event.stopPropagation();
          if (!option.disabled) choose(record, option);
        });
        record.menu.appendChild(item);
      });
    });
    if (!visible) {
      var empty = document.createElement("div");
      empty.className = "oz-dd-empty";
      empty.textContent = "No options available";
      record.menu.appendChild(empty);
    }
    setActive(record, record.active && !record.active.disabled && !optionHidden(record.active)
      ? record.active : selectedOption(select), false);
  }

  function open(record, activeOption) {
    if (record.select.disabled) return;
    if (openRecord && openRecord !== record) close(openRecord);
    sync(record);
    record.open = true;
    openRecord = record;
    record.active = activeOption || selectedOption(record.select);
    renderOptions(record);
    record.menu.hidden = false;
    record.button.setAttribute("aria-expanded", "true");
    position(record);
    setActive(record, record.active, true);
  }

  function close(record) {
    if (!record) return;
    record.open = false;
    record.menu.hidden = true;
    record.button.setAttribute("aria-expanded", "false");
    record.button.removeAttribute("aria-activedescendant");
    if (openRecord === record) openRecord = null;
  }

  function choose(record, option) {
    var changed = record.select.selectedIndex !== option.index;
    record.select.selectedIndex = option.index;
    record.select.value = option.value;
    close(record);
    sync(record);
    record.button.focus();
    if (changed) {
      record.select.dispatchEvent(new Event("input", { bubbles: true }));
      record.select.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }

  function move(record, delta) {
    var options = enabledOptions(record.select);
    if (!options.length) return;
    var current = options.indexOf(record.active || selectedOption(record.select));
    var next = current < 0 ? (delta > 0 ? 0 : options.length - 1)
      : Math.max(0, Math.min(options.length - 1, current + delta));
    if (!record.open) open(record, options[next]);
    else setActive(record, options[next], true);
  }

  function typeahead(record, key) {
    var now = Date.now();
    record.typeBuffer = now - (record.typeAt || 0) > 700 ? key : (record.typeBuffer || "") + key;
    record.typeAt = now;
    var options = enabledOptions(record.select);
    var start = Math.max(0, options.indexOf(record.active || selectedOption(record.select)));
    for (var i = 1; i <= options.length; i += 1) {
      var option = options[(start + i) % options.length];
      if (textOf(option).toLowerCase().indexOf(record.typeBuffer.toLowerCase()) === 0) {
        if (!record.open) open(record, option);
        else setActive(record, option, true);
        return;
      }
    }
  }

  function enhance(select) {
    if (!select || select.dataset.ozDropdown === "1" || select.multiple || select.size > 1) return;
    if (select.closest("[data-ownerz-native-select]")) return;
    select.dataset.ozDropdown = "1";
    uid += 1;

    var computed = window.getComputedStyle(select);
    var rect = select.getBoundingClientRect();
    var button = document.createElement("button");
    button.type = "button";
    button.className = (select.className ? select.className + " " : "") + "oz-dd-button";
    button.setAttribute("aria-haspopup", "listbox");
    button.setAttribute("aria-expanded", "false");
    var menuId = "oz-dd-menu-" + uid;
    button.setAttribute("aria-controls", menuId);
    if (select.id) button.dataset.ozFor = select.id;

    // Preserve the select's layout role without copying page drift:
    // full-width controls stay full-width, flex controls keep growing,
    // compact controls keep at least their rendered width.
    if (select.style.width) button.style.width = select.style.width;
    else if (computed.display === "block" || rect.width >= (select.parentElement ? select.parentElement.clientWidth - 2 : 0)) button.style.width = "100%";
    if (select.style.flex) button.style.flex = select.style.flex;
    else if (computed.flexGrow && computed.flexGrow !== "0") button.style.flex = computed.flex;
    if (select.style.minWidth) button.style.minWidth = select.style.minWidth;
    else if (rect.width) button.style.minWidth = Math.min(rect.width, 360) + "px";
    if (select.style.maxWidth) button.style.maxWidth = select.style.maxWidth;
    if (computed.marginTop !== "0px") button.style.marginTop = computed.marginTop;

    var value = document.createElement("span");
    value.className = "oz-dd-value";
    var chevron = document.createElement("span");
    chevron.className = "oz-dd-chevron";
    chevron.setAttribute("aria-hidden", "true");
    button.append(value, chevron);

    var menu = document.createElement("div");
    menu.className = "oz-dd-menu";
    menu.id = menuId;
    menu.setAttribute("role", "listbox");
    menu.setAttribute("aria-label", labelFor(select));
    menu.hidden = true;

    select.insertAdjacentElement("afterend", button);
    document.body.appendChild(menu);
    select.classList.add("oz-dd-native");
    select.setAttribute("aria-hidden", "true");
    select.tabIndex = -1;

    var record = { select: select, button: button, value: value, menu: menu, open: false, active: null };
    records.set(select, record);
    all.push(record);

    button.addEventListener("click", function (event) {
      event.preventDefault();
      event.stopPropagation();
      if (record.open) close(record);
      else open(record);
    });
    button.addEventListener("keydown", function (event) {
      var key = event.key;
      if (key === "ArrowDown" || key === "ArrowUp") {
        event.preventDefault();
        move(record, key === "ArrowDown" ? 1 : -1);
      } else if (key === "Home" || key === "End") {
        event.preventDefault();
        var options = enabledOptions(select);
        if (options.length) {
          var target = key === "Home" ? options[0] : options[options.length - 1];
          if (!record.open) open(record, target); else setActive(record, target, true);
        }
      } else if (key === "Enter" || key === " ") {
        event.preventDefault();
        if (record.open && record.active && !record.active.disabled) choose(record, record.active);
        else if (record.open) close(record);
        else open(record);
      } else if (key === "Escape") {
        if (record.open) { event.preventDefault(); close(record); }
      } else if (key === "Tab") {
        close(record);
      } else if (key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        typeahead(record, key);
      }
    });
    select.addEventListener("change", function () { sync(record); });
    select.addEventListener("input", function () { sync(record); });
    select.addEventListener("invalid", function () {
      button.focus();
      open(record);
    });
    if (select.form) select.form.addEventListener("reset", function () {
      window.setTimeout(function () { sync(record); }, 0);
    });

    var observer = new MutationObserver(function () { sync(record); });
    observer.observe(select, {
      childList: true, subtree: true,
      attributes: true,
      attributeFilter: ["disabled", "hidden", "label", "selected", "style", "class", "aria-label"],
    });
    record.observer = observer;
    sync(record);
  }

  function scan(root) {
    if (!root) return;
    if (root.nodeType === 1 && root.tagName === "SELECT") enhance(root);
    if (root.querySelectorAll) root.querySelectorAll("select").forEach(enhance);
  }

  function init() {
    scan(document);
    var observer = new MutationObserver(function (mutations) {
      mutations.forEach(function (mutation) {
        mutation.addedNodes.forEach(function (node) {
          if (node.nodeType === 1) scan(node);
        });
        mutation.removedNodes.forEach(function (node) {
          if (node.nodeType !== 1) return;
          var selects = node.tagName === "SELECT" ? [node] : Array.prototype.slice.call(node.querySelectorAll ? node.querySelectorAll("select") : []);
          selects.forEach(function (select) {
            var record = records.get(select);
            if (record && !select.isConnected) {
              close(record);
              record.menu.remove();
              if (record.observer) record.observer.disconnect();
            }
          });
        });
      });
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });

    document.addEventListener("pointerdown", function (event) {
      if (openRecord && !openRecord.menu.contains(event.target) && !openRecord.button.contains(event.target)) {
        close(openRecord);
      }
    }, true);
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && openRecord) close(openRecord);
    }, true);
    window.addEventListener("resize", function () { if (openRecord) position(openRecord); });
    window.addEventListener("scroll", function () { if (openRecord) position(openRecord); }, true);
    window.addEventListener("ownerz:network", function () {
      window.setTimeout(function () { all.forEach(sync); }, 0);
    });
    // Programmatic value/disabled writes do not mutate the DOM; a light
    // sync keeps wallet/media/expiry dynamic controls truthful.
    window.setInterval(function () {
      all = all.filter(function (record) { return record.select.isConnected; });
      all.forEach(sync);
    }, 600);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
