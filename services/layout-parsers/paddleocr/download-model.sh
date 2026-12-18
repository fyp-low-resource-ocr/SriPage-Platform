#!/bin/sh
set -eu
destination=$1
revision=b73668227b14316a38f8b345d6b474e4f1f0b84d
mkdir -p "$destination"
for file in inference.json inference.pdiparams inference.yml; do
    curl --fail --location --retry 3 --silent --show-error \
        "https://huggingface.co/PaddlePaddle/PP-DocLayoutV2/resolve/$revision/$file" \
        -o "$destination/$file.tmp"
    mv "$destination/$file.tmp" "$destination/$file"
done
