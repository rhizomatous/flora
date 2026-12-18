// Command flora lets an agent use the private API for its chat.
package main

import (
	"bytes"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const usage = `Usage:
  flora chat read CHAT_ID [--before CURSOR]

Prints a JSON page of referenced chat messages.`

func main() {
	if err := run(os.Args[1:], os.Stdout, "/home/flora"); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run(args []string, out io.Writer, home string) error {
	if len(args) == 0 || args[0] == "--help" || args[0] == "-h" || args[0] == "help" {
		_, err := fmt.Fprintln(out, usage)
		return err
	}
	req, err := request(args)
	if err != nil {
		return err
	}
	token, err := os.ReadFile(home + "/.flora-token")
	if err != nil || len(bytes.TrimSpace(token)) == 0 {
		return errors.New("Flora credential unavailable. Restart the chat to renew access.")
	}
	ca, err := os.ReadFile(home + "/.flora-ca.pem")
	roots := x509.NewCertPool()
	if err != nil || !roots.AppendCertsFromPEM(ca) {
		return errors.New("Flora certificate unavailable")
	}
	req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(string(token)))
	// Only the private CA can authorize this endpoint. Ignore project proxy
	// settings and never replay a credential or request body on a redirect.
	client := &http.Client{
		Transport:     &http.Transport{TLSClientConfig: &tls.Config{RootCAs: roots, MinVersion: tls.VersionTLS12}},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		Timeout:       3 * time.Minute,
	}
	defer client.CloseIdleConnections()
	return execute(client, req, out)
}

var chatID = regexp.MustCompile("^[a-zA-Z0-9_-]+$")

func request(args []string) (*http.Request, error) {
	if len(args) < 3 || args[0] != "chat" || args[1] != "read" || !chatID.MatchString(args[2]) {
		return nil, errors.New(usage)
	}
	path := "https://flora.internal/chats/" + args[2]
	if len(args) != 3 {
		if len(args) != 5 || args[3] != "--before" {
			return nil, errors.New(usage)
		}
		n, err := strconv.ParseInt(args[4], 10, 64)
		if err != nil || n <= 0 {
			return nil, errors.New("--before requires a positive message cursor")
		}
		path += "?before=" + strconv.FormatInt(n, 10)
	}
	return http.NewRequest(http.MethodGet, path, nil)
}

func execute(client *http.Client, req *http.Request, out io.Writer) error {
	resp, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("contact Flora: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		message, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
		return fmt.Errorf("Flora returned %s: %s", resp.Status, bytes.TrimSpace(message))
	}
	_, err = io.Copy(out, resp.Body)
	return err
}
