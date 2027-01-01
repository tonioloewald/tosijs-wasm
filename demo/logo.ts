/*
The README's logo, alive on the site. It is an image with `data-lottie="<animation.json>"`, so GitHub, npm and a
page without JavaScript show the image. Here the animation takes its place, starting at `data-lottie-start`, a
frame that looks like the image, so that nothing jumps.

It is still while it can't be seen, and where less motion is asked for the image stays. From tosijs-3d's
demo/scene-posters.ts, which has more to do. It can go when <tosi-lottie> shows its image until it plays, and stops
while it can't be seen (tosijs-ui's #3817 and #5150).
*/
import { scriptTag } from 'tosijs-ui'

// The one <tosi-lottie> loads, so that a page with both loads it once.
const PLAYER =
  'https://cdnjs.cloudflare.com/ajax/libs/bodymovin/5.12.2/lottie.min.js'

/** What is playing, and how to end it when its page is left. */
const playing = new Map<HTMLElement, () => void>()

async function animate(img: HTMLImageElement): Promise<void> {
  const { bodymovin } = await scriptTag(PLAYER, 'bodymovin')
  if (!img.isConnected) return
  const frame = document.createElement('span')
  frame.style.cssText = 'position: relative; display: inline-block'
  const stage = document.createElement('span')
  stage.style.cssText = 'position: absolute; inset: 0'
  stage.setAttribute('aria-hidden', 'true')
  img.replaceWith(frame)
  // The image stays, unseen: it keeps the size, and a screen reader reads it.
  frame.append(img, stage)
  const animation = bodymovin.loadAnimation({
    container: stage,
    path: img.dataset.lottie,
    renderer: 'svg',
    loop: true,
    autoplay: false,
  })
  // The file's own frames, not one for each time the display is drawn.
  animation.setSubframe(false)
  animation.addEventListener('DOMLoaded', () => {
    img.style.opacity = '0'
    animation.goToAndStop(Number(img.dataset.lottieStart ?? 0), true)
    const seen = new IntersectionObserver((entries) => {
      if (entries[entries.length - 1].isIntersecting) animation.play()
      else animation.pause()
    })
    seen.observe(frame)
    playing.set(frame, () => {
      seen.disconnect()
      animation.destroy()
    })
  })
}

/** Brings the logo to life on each page that has one, whenever it is drawn. */
export function liveLogo(): void {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const met = new WeakSet<Element>()
  const look = () => {
    for (const [frame, end] of playing)
      if (!frame.isConnected) {
        playing.delete(frame)
        end()
      }
    for (const img of Array.from(
      document.querySelectorAll<HTMLImageElement>('img[data-lottie]')
    )) {
      if (met.has(img)) continue
      met.add(img)
      animate(img).catch((e) => console.error('the logo stays still:', e))
    }
  }
  new MutationObserver(look).observe(document.body, {
    childList: true,
    subtree: true,
  })
  look()
}
