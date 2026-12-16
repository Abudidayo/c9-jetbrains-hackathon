from pathlib import Path

from scouter.catalog import STARTER, default_data_dir, main_checkout


def worktree(tmp_path: Path) -> tuple[Path, Path]:
    main = tmp_path / "repos" / "motif-scout"
    (main / ".git" / "worktrees" / "feature").mkdir(parents=True)
    tree = tmp_path / "worktrees" / "feature" / "motif-scout"
    tree.mkdir(parents=True)
    (tree / ".git").write_text(f"gitdir: {main / '.git' / 'worktrees' / 'feature'}\n", encoding="utf-8")
    return main, tree


def test_a_worktree_finds_the_starter_beside_the_main_checkout(tmp_path):
    main, tree = worktree(tmp_path)
    (main.parent / STARTER).mkdir()
    assert main_checkout(tree) == main
    assert default_data_dir(tree) == main.parent / STARTER


def test_a_starter_beside_the_worktree_wins(tmp_path):
    main, tree = worktree(tmp_path)
    (main.parent / STARTER).mkdir()
    (tree.parent / STARTER).mkdir()
    assert default_data_dir(tree) == tree.parent / STARTER


def test_the_main_checkout_keeps_the_place_beside_it(tmp_path):
    main, _ = worktree(tmp_path)
    assert main_checkout(main) == main
    assert default_data_dir(main) == main.parent / STARTER


def test_with_no_starter_anywhere_the_usual_place_is_returned(tmp_path):
    # The service then falls back to the invented sample, as before.
    _, tree = worktree(tmp_path)
    assert default_data_dir(tree) == tree.parent / STARTER


def test_an_unrecognised_git_file_is_treated_as_a_plain_checkout(tmp_path):
    repo = tmp_path / "repo"
    repo.mkdir()
    (repo / ".git").write_text("gitdir: /somewhere/else\n", encoding="utf-8")
    assert main_checkout(repo) == repo
