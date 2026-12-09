  Documentation: Adding a new image-header WhatsApp template
  
  Step 1 — Upload the image to WhatsApp Media API (once)
  get creds from fiinnybusiness/KrishiDukaan-V2/functions/.env.local

  curl -X POST \
    "https://graph.facebook.com/v20.0/<WA_PHONE_NUMBER_ID>/media" \
    -H "Authorization: Bearer <WA_ACCESS_TOKEN>" \
    -F "messaging_product=whatsapp" \
    -F "type=image/jpeg" \
    -F "file=@/path/to/image.jpg"

  Response:
  { "id": "1234567890123456" }

  That id is your media ID. Re-upload if the template stops showing the image — Meta expires unused IDs after ~30 days.

  Alternatively, if you uploaded a sample image when creating the template in Meta Business Manager, that handle works too.

  ---
  Step 2 — Store the media ID in Secret Manager
  
  firebase functions:secrets:set WA_YOUR_TEMPLATE_HEADER_ID
  # paste the media ID when prompted

  Verify it saved:
  firebase functions:secrets:access WA_YOUR_TEMPLATE_HEADER_ID

  ---
  Step 3 — Declare the secret in wa-dispatch.ts
  
  // add near the other header ID declarations
  const WA_YOUR_TEMPLATE_HEADER_ID = defineSecret("WA_YOUR_TEMPLATE_HEADER_ID");

  Add it to both function secrets:[] arrays (sendWaNotification + retryWaNotifications):

  secrets: [...existing..., WA_YOUR_TEMPLATE_HEADER_ID],

  ---
  Step 4 — Read it in templateResolver.ts

  case "your_template_name": {
    const headerImageId = process.env.WA_YOUR_TEMPLATE_HEADER_ID;
    if (!headerImageId) {
      throw new Error("WA_YOUR_TEMPLATE_HEADER_ID not set — add to secrets[] and redeploy");
    }
    return [
      { type: "header", parameters: [{ type: "image", image: { id: headerImageId } }] },
    ];
  }

  Also add "your_template_name" to resolveTemplateLanguage() if it's not Marathi.

  ---
  Step 5 — Add the ID to functions/.env.local (emulator only)
  
  WA_YOUR_TEMPLATE_HEADER_ID=1234567890123456

  ---
  Step 6 — Deploy

  firebase deploy --only functions:sendWaNotification,functions:retryWaNotifications

  Firebase automatically grants the compute service account read access to the new secret on first deploy.

  ---
  Quick checklist for every new image-header template
  
  - [ ] Image uploaded to WhatsApp Media API → got media ID
  - [ ] Media ID stored in Secret Manager (firebase functions:secrets:set)
  - [ ] defineSecret("...") added in wa-dispatch.ts
  - [ ] Secret added to secrets:[] for both send + retry functions
  - [ ] process.env.WA_YOUR_TEMPLATE_HEADER_ID used in templateResolver.ts (no fallback to another template's ID)
  - [ ] ID added to functions/.env.local for local emulator use
  - [ ] Deployed

  ---
  ---
  VIDEO HEADERS — Android compatibility (read this before uploading any video)

  A video header can play fine on laptop/WhatsApp Web yet fail on Android with:
    "This video isn't available because something is wrong with the video file."

  This is almost never a codec problem. Desktop WhatsApp downloads the whole file
  before playing, so it tolerates a bad file; Android streams it progressively and
  fails. The usual culprit is a NON–Fast-Start MP4 — the `moov` atom (the index a
  player needs to render frame one) sits at the END of the file instead of the front.

  A video uploaded to the WhatsApp Media API MUST be:
    - H.264 (AVC) video codec            (NOT HEVC/H.265, VP9, etc.)
    - AAC audio codec
    - yuv420p pixel format               (NOT yuv420p10le / yuv422 / yuv444)
    - Frame rate ≤ 30 fps                 (compatible, steady frame rate)
    - Fast Start MP4 metadata             (moov atom at the FRONT — the key fix)
    - ≤ 16 MB for the message media endpoint

  DO NOT eyeball this or trust the source export. Always run the prep script — it
  inspects with ffprobe, converts only what's wrong (a lossless remux when only Fast
  Start is missing, so quality/audio/aspect are untouched; a full H.264/yuv420p/AAC
  re-encode otherwise), re-verifies, and can upload the verified file:

    # inspect + convert + verify only (no upload):
    npm run wa:prepare-offer-video /path/to/video.mp4

    # convert, verify, then upload to the Cloud API and print the media ID:
    npm run wa:prepare-offer-video /path/to/video.mp4 -- --upload

  It writes the compatible file next to the source as `<name>.wa.mp4`. On --upload it
  prints the media ID to store exactly like an image header (Steps 2–6 above), e.g.
  WA_FIRST90_HEADER_ID. Creds are read from .env.local / .env (WA_ACCESS_TOKEN +
  WA_PHONE_NUMBER_ID). Media IDs still expire after ~30 days unused — re-run to refresh.

  If you must do it by hand, the minimal lossless Fast-Start remux is:

    ffmpeg -i input.mp4 -c copy -movflags +faststart output.mp4

  and the full re-encode when a codec/pixfmt/fps is wrong (preserves aspect ratio):

    ffmpeg -i input.mp4 \
      -vf "scale=trunc(iw/2)*2:trunc(ih/2)*2" \
      -c:v libx264 -profile:v high -pix_fmt yuv420p -preset slow -crf 20 -r 30 \
      -c:a aac -b:a 128k \
      -movflags +faststart output.mp4

  Verify (moov must appear BEFORE mdat):

    ffprobe -v error -show_streams output.mp4        # confirm h264 / yuv420p / aac / ≤30fps
    ffmpeg -v trace -i output.mp4 2>&1 | grep -E "type:'moov'|type:'mdat'"

