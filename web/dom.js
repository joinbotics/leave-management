export function element(tagName, options = {}, children = []) {
  const node = document.createElement(tagName);
  if (options.className) node.className = options.className;
  if (options.text) node.textContent = options.text;
  ["type", "name", "value", "placeholder", "min", "step", "maxLength",
    "inputMode", "pattern"].forEach((key) => {
    if (options[key] !== undefined) node[key] = options[key];
  });
  if (options.required) node.required = true;
  if (options.onClick) node.addEventListener("click", options.onClick);
  children.filter(Boolean).forEach((child) => node.append(child));
  return node;
}

export function label(text, input) {
  return element("label", { className: "field" }, [
    element("span", { text }),
    input
  ]);
}

export function tableContainer(table) {
  return element("div", { className: "table-container" }, [table]);
}

export function setMessage(node, message, isError = false) {
  node.textContent = message;
  node.className = isError ? "message danger" : "message";
}
