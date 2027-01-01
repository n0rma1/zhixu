// Adapter isolating the `pptx-preview` package API from the viewer component.
// Verified against the package README/types: init(dom, {width, height, mode}) ->
// PPTXPreviewer with preview(ArrayBuffer) / destroy().

export interface PptxRichViewer {
  preview: (file: ArrayBuffer) => Promise<unknown>
  destroy: () => void
}

let loaded: typeof import('pptx-preview') | null = null

async function loadLib(): Promise<typeof import('pptx-preview')> {
  if (!loaded) {
    loaded = await import('pptx-preview')
  }
  return loaded
}

/** Renders a .pptx byte buffer into the host element with true layout fidelity. */
export async function renderPptxRich(
  host: HTMLElement,
  file: ArrayBuffer,
  opts?: { width?: number }
): Promise<PptxRichViewer> {
  const { init } = await loadLib()
  const viewer = init(host, {
    width: opts?.width || 960,
    mode: 'list'
  })
  try {
    await viewer.preview(file)
    return viewer
  } catch (err) {
    try {
      viewer.destroy()
    } catch {
      // ignore double-destroy
    }
    throw err
  }
}
