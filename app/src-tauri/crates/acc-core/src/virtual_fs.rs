//! The virtual device's in-memory file system and its GET_FILES payload builder.
//!
//! Split out of [`crate::virtual_device`] for length; in C# both live in
//! `VirtualDeviceManager.cs`.
//!
//! The C# store is a `Dictionary<string, string>` that is only ever inserted into, so .NET
//! enumerates it in insertion order and the GET_FILES tree comes out in the order
//! `GetDefaultFileSystem` lists the paths. A `HashMap` would scramble that, so this keeps an
//! insertion-ordered `Vec`. It holds ~30 entries; a linear scan is not worth indexing.

use std::collections::HashMap;

/// `Dictionary<string, string>` of `"Dir/FILE.TXT"` → contents, insertion-ordered.
#[derive(Debug, Clone, Default)]
pub(crate) struct VirtualFileSystem {
    entries: Vec<(String, String)>,
}

impl VirtualFileSystem {
    /// `GetDefaultFileSystem` — the layout the firmware ships with, in its original order.
    pub(crate) fn default_for(device_id: u8) -> Self {
        let mut files = Self::default();

        for (path, content) in [
            ("Error/err_lv.ini", "[ErrorLevel]\nLevel=1"),
            ("Error/ERR_LVF.TXT", "2023-10-27 10:00:00 ERROR_01"),
            ("Error/note.ini", "Note=Check sensors"),
            ("Log/BOOT.TXT", "Boot Log..."),
            ("Log/ERROR.TXT", "Error Log..."),
            ("Log/INSP.TXT", "Inspection Log..."),
            ("Log/SENSOR.TXT", "Sensor Log..."),
            ("Media/MT_2.CSV", "Time,Pos\n0,10\n100,20"),
            ("Media/MT_3.CSV", "Time,Pos\n0,10\n100,20"),
            ("Media/MT_4.CSV", "Time,Pos\n0,10\n100,20"),
            ("Media/MT_5.CSV", "Time,Pos\n0,10\n100,20"),
            ("Media/MT_6.CSV", "Time,Pos\n0,10\n100,20"),
            ("Media/MT_ALL.CSV", "Time,Pos\n0,10\n100,20"),
            ("Midi/motor/placeholder.txt", ""),
            ("Midi/page/placeholder.txt", ""),
        ] {
            files.set(path, content);
        }

        files.set("Setting/DI_ID.TXT", &format!("DeviceID={device_id}"));

        for (path, content) in [
            ("Setting/MT_AT.TXT", "Value=100"),
            ("Setting/MT_ATT.TXT", "Value=200"),
            ("Setting/MT_CT.TXT", "Value=300"),
            ("Setting/MT_EL.TXT", "Value=400"),
            ("Setting/MT_LI.TXT", "Value=500"),
            ("Setting/MT_LK.TXT", "Value=600"),
            ("Setting/MT_MD.TXT", "Value=700"),
            ("Setting/MT_MS.TXT", "Value=800"),
            ("Setting/MT_PL.TXT", "Value=900"),
            ("Setting/MT_RP.TXT", "Value=1000"),
            ("Setting/MT_ST.TXT", "Value=1100"),
            (
                "Setting/MT_SC.TXT",
                "10:00,22:00,1\n10:00,22:00,1\n10:00,22:00,1\n10:00,22:00,1\n10:00,22:00,1\n10:00,22:00,1\n10:00,22:00,1",
            ),
            ("Setting/RE_TI.TXT", "Value=1200"),
        ] {
            files.set(path, content);
        }

        files
    }

    pub(crate) fn get(&self, path: &str) -> Option<&str> {
        self.entries
            .iter()
            .find(|(key, _)| key == path)
            .map(|(_, content)| content.as_str())
    }

    /// `fileSystem[path] = content` — overwrites in place, appends when the path is new.
    pub(crate) fn set(&mut self, path: &str, content: &str) {
        match self.entries.iter_mut().find(|(key, _)| key == path) {
            Some(entry) => entry.1 = content.to_owned(),
            None => self.entries.push((path.to_owned(), content.to_owned())),
        }
    }

    /// `BuildGetFilesPayload` — `count(2)` then one entry per node, depth-first.
    ///
    /// Each entry is `flags(1) + parent_index(2, signed, -1 for a root) + size(4) +
    /// name_len(1) + name + path_len(2) + path`.
    pub(crate) fn get_files_payload(&self) -> Vec<u8> {
        let flat = self.flatten_tree();

        let mut payload = Vec::new();
        payload.extend_from_slice(&(flat.len() as u16).to_le_bytes());

        for node in &flat {
            let name = node.name.as_bytes();
            let path = node.path.as_bytes();
            payload.push(u8::from(node.is_directory));
            payload.extend_from_slice(&(node.parent_index as i16).to_le_bytes());
            payload.extend_from_slice(&(node.size as u32).to_le_bytes());
            payload.push(name.len() as u8);
            payload.extend_from_slice(name);
            payload.extend_from_slice(&(path.len() as u16).to_le_bytes());
            payload.extend_from_slice(path);
        }

        payload
    }

    /// `BuildFileSystemTree` followed by `FlattenTree`.
    fn flatten_tree(&self) -> Vec<FlatNode> {
        let mut arena: Vec<Node> = Vec::new();
        let mut roots: Vec<usize> = Vec::new();
        let mut directories: HashMap<&str, usize> = HashMap::new();

        for (full_path, content) in &self.entries {
            // C# `string.Length` counts UTF-16 code units, not UTF-8 bytes; the size shown in
            // the file browser has to agree with the WinUI build for the same file.
            let size = content.encode_utf16().count() as i64;

            let parts: Vec<&str> = full_path.split('/').collect();
            let mut parent: Option<usize> = None;
            let mut part_start = 0usize;

            for (index, part) in parts.iter().enumerate() {
                // Joining `parts[..=index]` with '/' is just a prefix of `full_path`.
                let part_end = part_start + part.len();
                let current_path = &full_path[..part_end];
                part_start = part_end + 1;

                if index == parts.len() - 1 {
                    // Dedupe is by name within the parent, as in C#.
                    if !has_child_named(&arena, &roots, parent, part) {
                        let id = push_node(&mut arena, part, full_path, false, size);
                        attach(&mut arena, &mut roots, parent, id);
                    }
                } else {
                    if !directories.contains_key(current_path) {
                        let id = push_node(&mut arena, part, current_path, true, 0);
                        directories.insert(current_path, id);
                        if !has_child_named(&arena, &roots, parent, part) {
                            attach(&mut arena, &mut roots, parent, id);
                        }
                    }
                    parent = Some(directories[current_path]);
                }
            }
        }

        let mut flat = Vec::with_capacity(arena.len());
        flatten(&arena, &roots, -1, &mut flat);
        flat
    }
}

/// `FileSystemItem` while the tree is being built.
struct Node {
    name: String,
    path: String,
    is_directory: bool,
    size: i64,
    children: Vec<usize>,
}

/// One entry of the depth-first list the payload encodes.
struct FlatNode {
    name: String,
    path: String,
    is_directory: bool,
    size: i64,
    parent_index: i32,
}

fn push_node(
    arena: &mut Vec<Node>,
    name: &str,
    path: &str,
    is_directory: bool,
    size: i64,
) -> usize {
    arena.push(Node {
        name: name.to_owned(),
        path: path.to_owned(),
        is_directory,
        size,
        children: Vec::new(),
    });
    arena.len() - 1
}

fn has_child_named(arena: &[Node], roots: &[usize], parent: Option<usize>, name: &str) -> bool {
    let siblings = match parent {
        Some(id) => &arena[id].children,
        None => roots,
    };
    siblings.iter().any(|&id| arena[id].name == name)
}

fn attach(arena: &mut [Node], roots: &mut Vec<usize>, parent: Option<usize>, id: usize) {
    match parent {
        Some(parent_id) => arena[parent_id].children.push(id),
        None => roots.push(id),
    }
}

fn flatten(arena: &[Node], ids: &[usize], parent_index: i32, out: &mut Vec<FlatNode>) {
    for &id in ids {
        let node = &arena[id];
        let my_index = out.len() as i32;
        out.push(FlatNode {
            name: node.name.clone(),
            path: node.path.clone(),
            is_directory: node.is_directory,
            size: node.size,
            parent_index,
        });

        if node.is_directory && !node.children.is_empty() {
            flatten(arena, &node.children, my_index, out);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::VirtualFileSystem;

    #[test]
    fn serves_a_seven_day_schedule_file_next_to_the_motor_settings() {
        let files = VirtualFileSystem::default_for(1);
        let schedule = files.get("Setting/MT_SC.TXT").expect("MT_SC.TXT");
        let lines: Vec<&str> = schedule.split('\n').collect();
        assert_eq!(lines, vec!["10:00,22:00,1"; 7]);
        assert!(files.get("Setting/MT_ST.TXT").is_some());
    }
}
