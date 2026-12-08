import { getViewer } from "@/lib/auth";
import type { Metadata } from "next";
import { ProfileView } from "@/components/profile-view";
import { fetchProfile, getFollowersForUser, getFollowingForUser, getViewerFollowingIds } from "@/lib/data";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ handle: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { handle } = await params;
  const profile = await fetchProfile(handle);
  return {
    title: `${profile.user.displayName} (@${profile.user.handle})`,
    description: `${profile.user.bio} · ${profile.user.followersCount} followers`,
  };
}

export default async function ProfilePage({ params }: Props) {
  const { handle } = await params;
  const viewerId = (await getViewer())?.id;
  const profile = await fetchProfile(handle, viewerId);
  const [followers, following] = await Promise.all([
    getFollowersForUser(profile.user.id), getFollowingForUser(profile.user.id),
  ]);
  const viewerFollowingIds = await getViewerFollowingIds(
    viewerId,
    [...followers, ...following].map((u) => u.id),
  );

  return (
    <ProfileView
      profile={profile}
      followers={followers}
      following={following}
      viewerFollowingIds={viewerFollowingIds}
    />
  );
}
