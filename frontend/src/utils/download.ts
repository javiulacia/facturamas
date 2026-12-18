export function downloadFile(blob: Blob, name: string) {
  const link = document.createElement('a')
  const url = URL.createObjectURL(blob)
  link.href = url
  link.download = name
  document.body.appendChild(link)
  link.click()
  link.remove()
  // Let Electron pick up the download before releasing the blob.
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
