// A router small enough to read: each page is a <route-surface data-path> shown by removing `hidden`.
function render(): void {
  const pages = document.querySelectorAll<HTMLElement>("route-surface[data-path]")
  const match = [...pages].some((page) => page.dataset.path === location.pathname)
  for (const page of pages) page.hidden = page.dataset.path !== (match ? location.pathname : "/")
}

export function navigate(href: string): void {
  history.pushState(null, "", href)
  render()
}

export function startRouter(): void {
  document.addEventListener("click", (event) => {
    const link = (event.target as Element).closest<HTMLAnchorElement>("a[data-link]")
    if (!link) return
    event.preventDefault()
    navigate(link.getAttribute("href")!)
  })
  window.addEventListener("popstate", render)
  render()
}
