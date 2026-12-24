import type { Track } from "../../types/audio";
import { isVideoTrack } from "../../utils/videoTrack";

// Queue bookmarks resume the selected entry of a queue after a music/video
// queue switch or a restart, and let a video continue where it was left. A song
// chosen, or reached by Next, Previous or auto-advance, starts from the top.
// `resumeTrackId` names the entry a switch or restore positioned on its bookmark.
let resumeTrackId = "";
export const resumeTrack = () => resumeTrackId;
export const setResumeTrack = (id: string) => { resumeTrackId = id; };
export const withoutBookmarks = (bookmarks: Record<string, number>, ids: Set<string>) =>
  Object.fromEntries(Object.entries(bookmarks).filter(([id]) => !ids.has(id)));
export const leavePosition = (bookmarks: Record<string, number>, track: Track | undefined, time: number, duration: number) => {
  if (!track) return bookmarks;
  const rest = withoutBookmarks(bookmarks, new Set([track.id]));
  const finished = duration > 0 && time >= duration - .5;
  return isVideoTrack(track) && time > 0 && !finished ? { ...rest, [track.id]: time } : rest;
};
export const entryPosition = (track: Track | undefined, bookmarks: Record<string, number>) =>
  track && isVideoTrack(track) ? bookmarks[track.id] || 0 : 0;
