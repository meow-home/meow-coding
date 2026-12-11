/**
 * The changed-files column of the Git tab drags like the Files sidebar. The column
 * sits on the pane's right edge, so the same numbers the CSS defaults to are the
 * ones the splitter clamps against.
 */
export const GIT_SIDE_MIN_WIDTH = 180
/** The diff pane keeps at least this much room when the column is dragged wider. */
export const GIT_MAIN_MIN_WIDTH = 240
export const GIT_SIDE_WIDTH_KEY = 'meow.pane.gitChangesWidth'

/**
 * Width of the column for one pointer position: dragging left (a smaller `clientX`)
 * widens it, and neither the column nor the diff pane goes under its minimum.
 */
export function clampGitSideWidth(input: {
  startWidth: number
  startX: number
  clientX: number
  bodyWidth: number
}): number {
  const max = Math.max(GIT_SIDE_MIN_WIDTH, input.bodyWidth - GIT_MAIN_MIN_WIDTH)
  return Math.min(max, Math.max(GIT_SIDE_MIN_WIDTH, input.startWidth + input.startX - input.clientX))
}
