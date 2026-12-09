import React from 'react';

// SPORT TEXTURE: a close-up photo of each sport's ball (or gear) covering a
// button edge to edge behind its label: each option in the sport picker's menu
// (not the closed picker button). A dark wash on top keeps the gold
// label readable.
//
// Free photos from Wikimedia Commons, cropped to a strip
// (public/images/sports/, sources and licences in CREDITS.md there):
//   nfl  - a Wilson football's laces (CC0)
//   nba  - the top of a Spalding basketball (public domain)
//   mlb  - a baseball's stitching (CC BY-SA 2.0, Tage Olsin)
//   nhl  - a taped hockey stick blade and a puck on the ice (CC BY-SA 4.0, SergioRay)
//   ufc  - a pair of MMA gloves (CC BY-SA 3.0, Karnaz)
export const SPORT_PHOTOS = {
  nfl: { file: 'nfl.jpg', credit: 'Photo: Petey21, CC0, via Wikimedia Commons' },
  nba: { file: 'nba.jpg', credit: 'Photo: Hatmatbbat10, public domain, via Wikimedia Commons' },
  mlb: { file: 'mlb.jpg', credit: 'Photo: Tage Olsin, CC BY-SA 2.0, via Wikimedia Commons (cropped)' },
  nhl: { file: 'nhl.jpg', credit: 'Photo: SergioRay, CC BY-SA 4.0, via Wikimedia Commons (cropped)' },
  ufc: { file: 'ufc.jpg', credit: 'Photo: Karnaz, CC BY-SA 3.0, via Wikimedia Commons (cropped)' },
};

const photoUrl = (photo) => `${process.env.PUBLIC_URL || ''}/images/sports/${photo.file}`;

// all five fetched and decoded as soon as a sports page loads (this module comes
// with the sport picker), so the menu's buttons open with their photos already
// there, never filling in after
if (typeof window !== 'undefined') {
  Object.values(SPORT_PHOTOS).forEach((photo) => {
    const img = new Image();
    img.decoding = 'async';
    img.src = photoUrl(photo);
    img.decode?.().catch(() => {});
  });
}

const SportTexture = ({ sport }) => {
  const photo = SPORT_PHOTOS[sport];
  if (!photo) return null;
  return (
    <span
      className="sport-texture"
      aria-hidden="true"
      title={photo.credit}
      style={{ backgroundImage: `url(${photoUrl(photo)})` }}
    />
  );
};

export default SportTexture;
