const MAX_CONTEXT_IMAGE_BYTES = 2_500_000
const MAX_CONTEXT_IMAGE_SIDE = 1100

function byteLength(base64: string): number {
  return Math.ceil((base64.length * 3) / 4)
}

export async function prepareContextImage(base64?: string): Promise<string | undefined> {
  if (!base64) return undefined

  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => {
      if (
        byteLength(base64) <= MAX_CONTEXT_IMAGE_BYTES &&
        img.width <= MAX_CONTEXT_IMAGE_SIDE &&
        img.height <= MAX_CONTEXT_IMAGE_SIDE
      ) {
        resolve(base64)
        return
      }
      const scale = Math.min(1, MAX_CONTEXT_IMAGE_SIDE / Math.max(img.width, img.height))
      const width = Math.max(1, Math.round(img.width * scale))
      const height = Math.max(1, Math.round(img.height * scale))
      const canvas = document.createElement("canvas")
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext("2d")
      if (!ctx) {
        resolve(base64)
        return
      }
      ctx.drawImage(img, 0, 0, width, height)
      const compact = canvas.toDataURL("image/jpeg", 0.82).replace(/^data:image\/jpeg;base64,/, "")
      resolve(compact || base64)
    }
    img.onerror = () => resolve(base64)
    img.src = `data:image/png;base64,${base64}`
  })
}
