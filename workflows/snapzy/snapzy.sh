#!/bin/zsh

set -u

query=${1:-}
jq_bin=""

for candidate in /opt/homebrew/bin/jq /usr/local/bin/jq /usr/bin/jq; do
  if [[ -x "$candidate" ]]; then
    jq_bin="$candidate"
    break
  fi
done

if [[ -z "$jq_bin" ]]; then
  printf '%s\n' '{"strictmods":true,"iconresize":"fit","items":[{"title":"jq not found","subtitle":"Install jq to use this workflow","valid":false}]}'
  exit 0
fi

"$jq_bin" -n --arg query "$query" '
  def normalize:
    ascii_downcase | gsub("[^a-z0-9]+"; " ") | gsub("^ +| +$"; "");

  def action($title; $url; $keywords):
    {
      uid: $url,
      title: $title,
      subtitle: $url,
      arg: $url,
      valid: true,
      match: ($title + " " + $url + " " + $keywords),
      icon: {path: ("icons/" + ($url | sub("^snapzy://"; "") | gsub("/"; "-")) + ".png")},
      text: {copy: $url, largetype: $url}
    };

  [
    action("Capture Active Window"; "snapzy://capture/active-window"; "active focused front window screenshot"),
    action("Capture Area"; "snapzy://capture/area"; "area selection region screenshot"),
    action("Capture Fullscreen"; "snapzy://capture/fullscreen"; "fullscreen full screen screenshot"),
    action("Capture Application Window"; "snapzy://capture/application"; "application app window choose select screenshot"),
    action("Capture Area and Annotate"; "snapzy://capture/area-annotate"; "area screenshot annotate annotation markup editor"),
    action("Capture Scrolling Page"; "snapzy://capture/scrolling"; "scrolling long page webpage document screenshot"),
    action("Capture Text with OCR"; "snapzy://capture/ocr"; "ocr text recognize extract screenshot"),
    action("Capture Smart Element"; "snapzy://capture/smart-element"; "smart element ui hover detect screenshot"),
    action("Capture Object Cutout"; "snapzy://capture/object-cutout"; "object cutout remove background transparent screenshot"),
    action("Record Screen"; "snapzy://record/screen"; "record recording video gif screen"),
    action("Record Application Window"; "snapzy://record/application"; "record recording video gif application app window"),
    action("Open Annotation Editor"; "snapzy://open/annotate"; "open annotate annotation markup editor"),
    action("Open Video Editor"; "snapzy://open/video-editor"; "open video editor edit"),
    action("Open Cloud Uploads"; "snapzy://open/cloud-uploads"; "open cloud upload uploads history"),
    action("Open Capture History"; "snapzy://open/history"; "open local capture recording history"),
    action("Show Keyboard Shortcuts"; "snapzy://show/shortcuts"; "show keyboard shortcuts hotkeys list"),
    action("Open Settings"; "snapzy://settings"; "open settings preferences")
  ] as $actions
  | ($query | normalize) as $needle
  | {
      strictmods: true,
      iconresize: "fit",
      items: (
        $actions
        | if $needle == "" then .
          else map(select((.match | normalize | contains($needle))))
          end
      )
    }
  | if $needle == "" then . + {cache: {seconds: 86400}} else . end
'
