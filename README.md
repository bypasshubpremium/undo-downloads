# undo-downloads

Sorts the loose files in your Downloads folder into folders by type, and can put them back.

```
$ undo-downloads downloads
holiday.jpg  ->  Images/holiday.jpg
invoice.pdf  ->  Documents/invoice (2).pdf
meeting.mp3  ->  Audio/meeting.mp3
project.zip  ->  Archives/project.zip
setup.exe    ->  Installers/setup.exe

5 files would move. Nothing has changed yet, add --go to do it.
```

After running it with `--go`, then deleting the mp3:

```
$ undo-downloads undo downloads
Installers/setup.exe       ->  setup.exe
Archives/project.zip       ->  project.zip
Documents/invoice (2).pdf  ->  invoice.pdf
Images/holiday.jpg         ->  holiday.jpg
skipped Audio/meeting.mp3: not there any more

4 files put back.
```

## Run it

    npx github:bypasshubpremium/undo-downloads          show the plan, change nothing
    npx github:bypasshubpremium/undo-downloads --go     move the files
    npx github:bypasshubpremium/undo-downloads undo     put the last run back

Needs Node 20 or newer. Add a folder path to use something other than `~/Downloads`. `--help` prints the usage. Running `undo` again goes one run further back.

Folders, links, dotfiles, `desktop.ini` and `.crdownload`, `.part`, `.tmp` and `.download` files stay where they are. Nothing is overwritten. The move log is `.undo-downloads.jsonl` in the sorted folder; without it there is nothing to undo.

Limits: let downloads finish first, because unfinished ones are only recognised by extension; hidden files on Windows are sorted like any other; if you moved your Downloads folder, pass its path.

Tested on Windows 10 with Node 26. Not tested on a real macOS or Linux machine.
