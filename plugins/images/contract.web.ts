// The images plugin's names on the page: its side entry's token, so another page part can open the Images pane.
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { plugin } from "@earendil-works/pi-roam/v1/web";

const imagesWeb = plugin("rcarmo.images");

/** The Images pane, a side entry of a session view: the images where a conversation works (none: the view's own). */
export const ImagesPaneToken = imagesWeb.sidePart<ConversationKey | undefined>("images");
