export type PublicActorHandle = "petri" | "gogam";

export interface PublicActor {
  handle: PublicActorHandle;
  actorType: "Person" | "Organization";
  displayName: string;
  summaryFi: string;
  summaryEn: string;
  avatarUrl: string;
  headerUrl: string | null;
}

export interface PublicMediaItem {
  id: string;
  postId: string;
  blobKey: string;
  url: string;
  mimeType: string;
  altText: string;
  width: number;
  height: number;
  sortOrder: number;
}

export interface PublicPost {
  id: string;
  actorHandle: PublicActorHandle;
  contentMarkdown: string;
  contentHtml: string;
  summaryCw: string | null;
  lang: string;
  tags: string[];
  articlePath: string | null;
  inReplyToUri: string | null;
  boostedByPetri: boolean;
  publishedAt: string;
  updatedAt: string;
  media: PublicMediaItem[];
  likeCount: number;
  announceCount: number;
  totalReplyCount: number;
  approvedReplyCount: number;
}

export interface PublicReply {
  id: string;
  rootPostId: string;
  parentUri: string;
  noteUri: string;
  authorUri: string;
  authorHandle: string;
  authorName: string;
  authorUrl: string;
  authorAvatar: string | null;
  contentHtml: string;
  lang: string | null;
  status: "pending" | "approved" | "hidden";
  isOwnReply: boolean;
  localPostId: string | null;
  publishedAt: string;
}
